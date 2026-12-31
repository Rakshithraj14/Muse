import type { SyncedLead, User, WorkspaceDetail, WorkspaceMember } from "@leadlens/shared";
import { HttpError } from "../http";
import { leads } from "../routes/leads";
import { nextVersion, type SyncRow } from "../sync/store";

export const DEFAULT_SEAT_LIMIT = 5;

interface WorkspaceRow {
  id: string;
  name: string;
  owner_id: string;
  plan: WorkspaceDetail["plan"];
  seat_limit: number;
  created_at: string;
  updated_at: string;
}

interface MemberRow {
  user_id: string;
  email: string;
  name: string;
  role: WorkspaceMember["role"];
  joined_at: string;
}

function toMember(row: MemberRow): WorkspaceMember {
  return {
    userId: row.user_id,
    email: row.email,
    name: row.name,
    role: row.role,
    joinedAt: row.joined_at,
  };
}

export async function listWorkspaces(db: D1Database, userId: string): Promise<WorkspaceDetail[]> {
  const { results: rows } = await db
    .prepare(
      `SELECT w.* FROM workspaces w
       JOIN workspace_members m ON m.workspace_id = w.id
       WHERE m.user_id = ?1
       ORDER BY w.created_at DESC`,
    )
    .bind(userId)
    .all<WorkspaceRow>();
  if (rows.length === 0) return [];
  const details: WorkspaceDetail[] = [];
  for (const row of rows) details.push(await hydrateWorkspace(db, row));
  return details;
}

export async function getWorkspace(
  db: D1Database,
  userId: string,
  workspaceId: string,
): Promise<WorkspaceDetail> {
  const row = await db
    .prepare(
      `SELECT w.* FROM workspaces w
       JOIN workspace_members m ON m.workspace_id = w.id
       WHERE w.id = ?1 AND m.user_id = ?2`,
    )
    .bind(workspaceId, userId)
    .first<WorkspaceRow>();
  if (!row) throw new HttpError(404, "not_found", "Workspace not found.");
  return hydrateWorkspace(db, row);
}

export async function createWorkspace(
  db: D1Database,
  user: User,
  name: string,
): Promise<WorkspaceDetail> {
  if (user.plan !== "team") {
    throw new HttpError(402, "plan_required", "Team workspaces require the Team plan.");
  }
  const id = crypto.randomUUID().replace(/-/g, "");
  const now = new Date().toISOString();

  await db.batch([
    db
      .prepare(
        `INSERT INTO workspaces (id, name, owner_id, plan, seat_limit, created_at, updated_at)
         VALUES (?1, ?2, ?3, 'team', ?4, ?5, ?5)`,
      )
      .bind(id, name, user.id, DEFAULT_SEAT_LIMIT, now),
    db
      .prepare(
        `INSERT INTO workspace_members (workspace_id, user_id, role, joined_at)
         VALUES (?1, ?2, 'owner', ?3)`,
      )
      .bind(id, user.id, now),
  ]);

  return getWorkspace(db, user.id, id);
}

export async function inviteMember(
  db: D1Database,
  actorId: string,
  workspaceId: string,
  email: string,
  role: "manager" | "member",
): Promise<{ inviteId: string; email: string; role: "manager" | "member" }> {
  const membership = await db
    .prepare("SELECT role FROM workspace_members WHERE workspace_id = ?1 AND user_id = ?2")
    .bind(workspaceId, actorId)
    .first<{ role: WorkspaceMember["role"] }>();
  if (!membership) throw new HttpError(404, "not_found", "Workspace not found.");
  if (membership.role === "member") {
    throw new HttpError(403, "forbidden", "Only owners and managers can invite members.");
  }

  const normalized = email.trim().toLowerCase();
  const existingMember = await db
    .prepare(
      `SELECT 1 FROM workspace_members m
       JOIN users u ON u.id = m.user_id
       WHERE m.workspace_id = ?1 AND lower(u.email) = ?2`,
    )
    .bind(workspaceId, normalized)
    .first();
  if (existingMember) {
    throw new HttpError(409, "already_member", "This person is already in the workspace.");
  }

  const inviteId = crypto.randomUUID().replace(/-/g, "");
  const now = new Date().toISOString();

  // Atomically enforce seat limit (active members + pending invites < seat_limit).
  try {
    const inserted = await db
      .prepare(
        `INSERT INTO workspace_invites (id, workspace_id, email, role, invited_by, created_at)
         SELECT ?1, ?2, ?3, ?4, ?5, ?6
         WHERE (
           (SELECT COUNT(*) FROM workspace_members WHERE workspace_id = ?2) +
           (SELECT COUNT(*) FROM workspace_invites WHERE workspace_id = ?2 AND accepted_at IS NULL)
         ) < (SELECT seat_limit FROM workspaces WHERE id = ?2)
         RETURNING id`,
      )
      .bind(inviteId, workspaceId, normalized, role, actorId, now)
      .first<{ id: string }>();
    if (!inserted) {
      throw new HttpError(409, "seat_limit_reached", "All seats in this workspace are in use or invited.");
    }
  } catch (error) {
    if (error instanceof HttpError) throw error;
    if (error instanceof Error && /UNIQUE constraint failed/.test(error.message)) {
      throw new HttpError(409, "already_invited", "An invite has already been sent to this email.");
    }
    throw error;
  }

  return { inviteId, email: normalized, role };
}

export async function acceptInvite(
  db: D1Database,
  user: User,
  workspaceId: string,
): Promise<WorkspaceDetail> {
  const email = user.email.trim().toLowerCase();
  const invite = await db
    .prepare(
      `SELECT id, role, accepted_at FROM workspace_invites
       WHERE workspace_id = ?1 AND email = ?2`,
    )
    .bind(workspaceId, email)
    .first<{ id: string; role: "manager" | "member"; accepted_at: string | null }>();
  if (!invite) throw new HttpError(404, "invite_not_found", "No invite found for your email.");
  if (invite.accepted_at) return getWorkspace(db, user.id, workspaceId);

  const now = new Date().toISOString();
  const [inserted] = await db.batch([
    db
      .prepare(
        `INSERT INTO workspace_members (workspace_id, user_id, role, joined_at)
         SELECT ?1, ?2, ?3, ?4
         WHERE (SELECT COUNT(*) FROM workspace_members WHERE workspace_id = ?1)
             < (SELECT seat_limit FROM workspaces WHERE id = ?1)
         ON CONFLICT (workspace_id, user_id) DO NOTHING
         RETURNING user_id`,
      )
      .bind(workspaceId, user.id, invite.role, now),
    db
      .prepare(
        `UPDATE workspace_invites SET accepted_at = ?3
         WHERE id = ?1 AND accepted_at IS NULL
           AND EXISTS (SELECT 1 FROM workspace_members WHERE workspace_id = ?2 AND user_id = ?4)`,
      )
      .bind(invite.id, workspaceId, now, user.id),
  ]);

  if (!inserted?.results[0]) {
    const already = await db
      .prepare("SELECT 1 FROM workspace_members WHERE workspace_id = ?1 AND user_id = ?2")
      .bind(workspaceId, user.id)
      .first();
    if (!already) {
      throw new HttpError(409, "seat_limit_reached", "This workspace has no open seats left.");
    }
  }

  return getWorkspace(db, user.id, workspaceId);
}

export async function removeMember(
  db: D1Database,
  actorId: string,
  workspaceId: string,
  targetUserId: string,
): Promise<WorkspaceDetail | null> {
  const actor = await db
    .prepare("SELECT role FROM workspace_members WHERE workspace_id = ?1 AND user_id = ?2")
    .bind(workspaceId, actorId)
    .first<{ role: WorkspaceMember["role"] }>();
  if (!actor) throw new HttpError(404, "not_found", "Workspace not found.");

  const target = await db
    .prepare("SELECT role FROM workspace_members WHERE workspace_id = ?1 AND user_id = ?2")
    .bind(workspaceId, targetUserId)
    .first<{ role: WorkspaceMember["role"] }>();
  if (!target) throw new HttpError(404, "not_found", "Member not found.");
  if (target.role === "owner") {
    throw new HttpError(409, "cannot_remove_owner", "The workspace owner cannot be removed.");
  }
  if (actorId !== targetUserId && actor.role === "member") {
    throw new HttpError(403, "forbidden", "Only owners and managers can remove other members.");
  }

  await db
    .prepare("DELETE FROM workspace_members WHERE workspace_id = ?1 AND user_id = ?2")
    .bind(workspaceId, targetUserId)
    .run();

  return actorId === targetUserId ? null : getWorkspace(db, actorId, workspaceId);
}

export async function shareLeadWithWorkspace(
  db: D1Database,
  userId: string,
  workspaceId: string,
  leadId: string,
): Promise<SyncedLead> {
  const member = await db
    .prepare("SELECT 1 FROM workspace_members WHERE workspace_id = ?1 AND user_id = ?2")
    .bind(workspaceId, userId)
    .first();
  if (!member) throw new HttpError(404, "not_found", "Workspace not found.");

  const row = await db
    .prepare(
      `UPDATE leads
       SET workspace_id = ?3,
           scanned_by = COALESCE(scanned_by, user_id),
           version = ${nextVersion("leads")}
       WHERE user_id = ?1 AND id = ?2 AND deleted_at IS NULL
       RETURNING *`,
    )
    .bind(userId, leadId, workspaceId)
    .first<SyncRow>();
  if (!row) throw new HttpError(404, "not_found", "Lead not found.");
  return leads.toItem(row);
}

export async function listWorkspaceLeads(
  db: D1Database,
  userId: string,
  workspaceId: string,
  scannedBy: string | null,
): Promise<SyncedLead[]> {
  const member = await db
    .prepare("SELECT 1 FROM workspace_members WHERE workspace_id = ?1 AND user_id = ?2")
    .bind(workspaceId, userId)
    .first();
  if (!member) throw new HttpError(404, "not_found", "Workspace not found.");

  const query = scannedBy
    ? db
        .prepare(
          `SELECT * FROM leads
           WHERE workspace_id = ?1 AND deleted_at IS NULL
             AND COALESCE(scanned_by, user_id) = ?2
           ORDER BY updated_at DESC`,
        )
        .bind(workspaceId, scannedBy)
    : db
        .prepare(
          `SELECT * FROM leads
           WHERE workspace_id = ?1 AND deleted_at IS NULL
           ORDER BY updated_at DESC`,
        )
        .bind(workspaceId);
  const { results } = await query.all<SyncRow>();
  return results.map(leads.toItem);
}

async function hydrateWorkspace(db: D1Database, row: WorkspaceRow): Promise<WorkspaceDetail> {
  const { results: members } = await db
    .prepare(
      `SELECT m.user_id, u.email, u.name, m.role, m.joined_at
       FROM workspace_members m
       JOIN users u ON u.id = m.user_id
       WHERE m.workspace_id = ?1
       ORDER BY m.joined_at`,
    )
    .bind(row.id)
    .all<MemberRow>();
  return {
    id: row.id,
    name: row.name,
    ownerId: row.owner_id,
    plan: row.plan,
    seatLimit: row.seat_limit,
    memberCount: members.length,
    members: members.map(toMember),
    createdAt: row.created_at,
  };
}
