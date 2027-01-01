import type {
  SyncedLead,
  User,
  WorkspaceDetail,
  WorkspaceInvitation,
  WorkspaceInvite,
  WorkspaceLead,
  WorkspaceLink,
  WorkspaceMember,
} from "@leadlens/shared";
import { MAX_VOICE_NOTES_PER_LEAD } from "@leadlens/shared/schemas";
import type { WorkspaceMergeInput } from "@leadlens/shared/schemas";
import { planAt, teamRuns } from "../billing/entitlement";
import { HttpError } from "../http";
import { leads, returnMergedLeads } from "../routes/leads";
import { nextVersion, type SyncRow } from "../sync/store";

export const DEFAULT_SEAT_LIMIT = 5;
/** For invites, the open link and the offer to take over a team. */
export const INVITE_DAYS = 7;

type Role = WorkspaceMember["role"];

const inviteEnd = (now: Date) => new Date(now.getTime() + INVITE_DAYS * 24 * 60 * 60 * 1000).toISOString();
const newId = () => crypto.randomUUID().replace(/-/g, "");

/** Seats taken by invites that can still be accepted. ?2 is the workspace, ?3 an email that does not count. */
const RESERVED_SEATS = (now: string) => `(SELECT COUNT(*) FROM workspace_invites
  WHERE workspace_id = ?2 AND email != ?3 AND accepted_at IS NULL AND expires_at > ${now})`;

interface WorkspaceRow {
  id: string;
  name: string;
  owner_id: string;
  /** What the owner has right now. The column of the same name in the table is not used. */
  owner_plan: WorkspaceDetail["plan"];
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
    role: row.role === "owner" ? "owner" : "member",
    joinedAt: row.joined_at,
  };
}

export async function listWorkspaces(db: D1Database, userId: string): Promise<WorkspaceDetail[]> {
  const { results: rows } = await db
    .prepare(
      `SELECT w.*, ${planAt("?2", "w.owner_id")} AS owner_plan FROM workspaces w
       JOIN workspace_members m ON m.workspace_id = w.id
       WHERE m.user_id = ?1
       ORDER BY w.created_at DESC`,
    )
    .bind(userId, new Date().toISOString())
    .all<WorkspaceRow>();
  if (rows.length === 0) return [];
  const details: WorkspaceDetail[] = [];
  for (const row of rows) details.push(await hydrateWorkspace(db, row, userId));
  return details;
}

export async function getWorkspace(
  db: D1Database,
  userId: string,
  workspaceId: string,
): Promise<WorkspaceDetail> {
  const row = await db
    .prepare(
      `SELECT w.*, ${planAt("?3", "w.owner_id")} AS owner_plan FROM workspaces w
       JOIN workspace_members m ON m.workspace_id = w.id
       WHERE w.id = ?1 AND m.user_id = ?2`,
    )
    .bind(workspaceId, userId, new Date().toISOString())
    .first<WorkspaceRow>();
  if (!row) throw new HttpError(404, "not_found", "Workspace not found.");
  return hydrateWorkspace(db, row, userId);
}

export async function createWorkspace(
  db: D1Database,
  user: User,
  name: string,
  id = newId(),
): Promise<WorkspaceDetail> {
  if (user.plan !== "team") {
    throw new HttpError(402, "plan_required", "Team workspaces require the Team plan.");
  }
  const now = new Date().toISOString();

  // The same id again is a request whose answer was lost.
  await db.batch([
    db
      .prepare(
        `INSERT INTO workspaces (id, name, owner_id, plan, seat_limit, created_at, updated_at)
         VALUES (?1, ?2, ?3, 'team', ?4, ?5, ?5)
         ON CONFLICT (id) DO NOTHING`,
      )
      .bind(id, name, user.id, DEFAULT_SEAT_LIMIT, now),
    db
      .prepare(
        `INSERT INTO workspace_members (workspace_id, user_id, role, joined_at)
         SELECT id, owner_id, 'owner', ?3 FROM workspaces WHERE id = ?1 AND owner_id = ?2
         ON CONFLICT (workspace_id, user_id) DO NOTHING`,
      )
      .bind(id, user.id, now),
  ]);

  return getWorkspace(db, user.id, id);
}

/** The role of a member. Workspaces of others look like they do not exist. */
async function roleOf(db: D1Database, userId: string, workspaceId: string): Promise<Role> {
  const row = await db
    .prepare("SELECT role FROM workspace_members WHERE workspace_id = ?1 AND user_id = ?2")
    .bind(workspaceId, userId)
    .first<{ role: Role }>();
  if (!row) throw new HttpError(404, "not_found", "Workspace not found.");
  return row.role;
}

async function requireOwner(db: D1Database, userId: string, workspaceId: string, action: string): Promise<void> {
  if ((await roleOf(db, userId, workspaceId)) !== "owner") {
    throw new HttpError(403, "forbidden", `Only the owner of the team can ${action}.`);
  }
}

/** Call after the check that the user is in the team, as the answer tells about it. */
async function requireRunning(db: D1Database, workspaceId: string): Promise<void> {
  const row = await db
    .prepare(`SELECT ${teamRuns("?1", "?2")} AS runs`)
    .bind(workspaceId, new Date().toISOString())
    .first<{ runs: number }>();
  if (row?.runs) return;
  throw new HttpError(
    402,
    "team_plan_ended",
    "This team is read-only, because the Team plan of its owner has ended. Leads can still be seen and exported.",
  );
}

/** SQL for the same check inside a write, for someone who loses the role at that very moment. */
const isOwner = (workspace: string, user: string) => `EXISTS (SELECT 1 FROM workspace_members
  WHERE workspace_id = ${workspace} AND user_id = ${user} AND role = 'owner')`;

function seatsTaken(): HttpError {
  return new HttpError(409, "seat_limit_reached", "All seats in this workspace are in use or invited.");
}

interface InviteRow {
  id: string;
  email: string;
  created_at: string;
  expires_at: string;
}

function toInvite(row: InviteRow, now: string): WorkspaceInvite {
  return {
    id: row.id,
    email: row.email,
    role: "member",
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    expired: row.expires_at <= now,
  };
}

/** An invite that has ended, or that belongs to someone who has left since, is made anew. */
export async function inviteMember(
  db: D1Database,
  actorId: string,
  workspaceId: string,
  email: string,
): Promise<WorkspaceInvite> {
  await requireOwner(db, actorId, workspaceId, "invite people");
  await requireRunning(db, workspaceId);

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

  const now = new Date();
  // Checks the seats (members and open invites), the owner and the plan, and writes, in one statement.
  const row = await db
    .prepare(
      `INSERT INTO workspace_invites (id, workspace_id, email, role, invited_by, created_at, expires_at)
       SELECT ?1, ?2, ?3, 'member', ?4, ?5, ?6
       WHERE (SELECT COUNT(*) FROM workspace_members WHERE workspace_id = ?2) + ${RESERVED_SEATS("?5")}
           < (SELECT seat_limit FROM workspaces WHERE id = ?2)
         AND ${isOwner("?2", "?4")} AND ${teamRuns("?2", "?5")}
       ON CONFLICT (workspace_id, email) DO UPDATE SET
         id = excluded.id, role = excluded.role, invited_by = excluded.invited_by,
         created_at = excluded.created_at, expires_at = excluded.expires_at, accepted_at = NULL
         WHERE accepted_at IS NOT NULL OR expires_at IS NULL OR expires_at <= excluded.created_at
       RETURNING *`,
    )
    .bind(newId(), workspaceId, normalized, actorId, now.toISOString(), inviteEnd(now))
    .first<InviteRow>();
  if (row) return toInvite(row, now.toISOString());
  await requireOwner(db, actorId, workspaceId, "invite people");
  await requireRunning(db, workspaceId);

  const open = await db
    .prepare(
      `SELECT 1 FROM workspace_invites
       WHERE workspace_id = ?1 AND email = ?2 AND accepted_at IS NULL AND expires_at > ?3`,
    )
    .bind(workspaceId, normalized, now.toISOString())
    .first();
  if (open) throw new HttpError(409, "already_invited", "This email already has an open invite.");
  throw seatsTaken();
}

/** Invites nobody has accepted yet, ended ones included, and the open link. */
export async function listInvites(
  db: D1Database,
  actorId: string,
  workspaceId: string,
): Promise<{ invites: WorkspaceInvite[]; link: WorkspaceLink | null }> {
  await requireOwner(db, actorId, workspaceId, "see invites");
  const now = new Date().toISOString();
  const { results } = await db
    .prepare(
      `SELECT * FROM workspace_invites WHERE workspace_id = ?1 AND accepted_at IS NULL
       ORDER BY created_at DESC`,
    )
    .bind(workspaceId)
    .all<InviteRow>();
  const link = await db
    .prepare("SELECT code, expires_at FROM workspace_links WHERE workspace_id = ?1")
    .bind(workspaceId)
    .first<{ code: string; expires_at: string }>();
  return {
    invites: results.map((row) => toInvite(row, now)),
    link: link && { code: link.code, expiresAt: link.expires_at, expired: link.expires_at <= now },
  };
}

/** Revoking twice is fine. An invite that was accepted meanwhile stays, as the person is in. */
export async function revokeInvite(
  db: D1Database,
  actorId: string,
  workspaceId: string,
  inviteId: string,
): Promise<void> {
  await requireOwner(db, actorId, workspaceId, "withdraw invites");
  await db
    .prepare("DELETE FROM workspace_invites WHERE workspace_id = ?1 AND id = ?2 AND accepted_at IS NULL")
    .bind(workspaceId, inviteId)
    .run();
}

/** Makes a new open link. The one before stops working. */
export async function replaceLink(db: D1Database, actorId: string, workspaceId: string): Promise<WorkspaceLink> {
  await requireOwner(db, actorId, workspaceId, "create an invite link");
  await requireRunning(db, workspaceId);
  const now = new Date();
  const code = newId();
  const expiresAt = inviteEnd(now);
  const saved = await db
    .prepare(
      `INSERT INTO workspace_links (workspace_id, code, created_by, created_at, expires_at)
       SELECT ?1, ?2, ?3, ?4, ?5 WHERE ${isOwner("?1", "?3")} AND ${teamRuns("?1", "?4")}
       ON CONFLICT (workspace_id) DO UPDATE SET code = excluded.code, created_by = excluded.created_by,
         created_at = excluded.created_at, expires_at = excluded.expires_at
       RETURNING code`,
    )
    .bind(workspaceId, code, actorId, now.toISOString(), expiresAt)
    .first();
  if (!saved) {
    await requireOwner(db, actorId, workspaceId, "create an invite link");
    await requireRunning(db, workspaceId);
    throw new HttpError(503, "busy", "Please try again shortly.", {}, { "Retry-After": "1" });
  }
  return { code, expiresAt, expired: false };
}

export async function removeLink(db: D1Database, actorId: string, workspaceId: string): Promise<void> {
  await requireOwner(db, actorId, workspaceId, "turn off the invite link");
  await db.prepare("DELETE FROM workspace_links WHERE workspace_id = ?1").bind(workspaceId).run();
}

interface InvitationRow {
  workspace_id: string;
  workspace_name: string;
  invited_by: string;
  expires_at: string;
}

function toInvitation(row: InvitationRow, now: string): WorkspaceInvitation {
  return {
    workspaceId: row.workspace_id,
    workspaceName: row.workspace_name,
    invitedBy: row.invited_by,
    role: "member",
    expiresAt: row.expires_at,
    expired: row.expires_at <= now,
  };
}

/** Invites for the user's own email, in workspaces they are not in yet. */
export async function listInvitations(db: D1Database, user: User): Promise<WorkspaceInvitation[]> {
  const { results } = await db
    .prepare(
      `SELECT i.workspace_id, w.name AS workspace_name, COALESCE(NULLIF(u.name, ''), u.email) AS invited_by,
         i.expires_at
       FROM workspace_invites i
       JOIN workspaces w ON w.id = i.workspace_id
       JOIN users u ON u.id = i.invited_by
       WHERE i.email = ?1 AND i.accepted_at IS NULL AND NOT EXISTS (
         SELECT 1 FROM workspace_members m WHERE m.workspace_id = i.workspace_id AND m.user_id = ?2)
       ORDER BY i.created_at DESC`,
    )
    .bind(user.email.trim().toLowerCase(), user.id)
    .all<InvitationRow>();
  const now = new Date().toISOString();
  return results.map((row) => toInvitation(row, now));
}

export async function readLink(db: D1Database, code: string): Promise<WorkspaceInvitation> {
  const row = await db
    .prepare(
      `SELECT l.workspace_id, w.name AS workspace_name, COALESCE(NULLIF(u.name, ''), u.email) AS invited_by,
         l.expires_at
       FROM workspace_links l
       JOIN workspaces w ON w.id = l.workspace_id
       JOIN users u ON u.id = l.created_by
       WHERE l.code = ?1`,
    )
    .bind(code)
    .first<InvitationRow>();
  if (!row) throw new HttpError(404, "link_not_found", "This invite link was turned off or replaced. Ask for a new one.");
  return toInvitation(row, new Date().toISOString());
}

export async function joinByLink(db: D1Database, user: User, code: string): Promise<WorkspaceDetail> {
  const { workspaceId, expired } = await readLink(db, code);
  if (await isMember(db, user.id, workspaceId)) return getWorkspace(db, user.id, workspaceId);

  // Their own invite has a seat reserved.
  const own = (await listInvitations(db, user)).find((invite) => invite.workspaceId === workspaceId);
  if (own && !own.expired) return acceptInvite(db, user, workspaceId);
  if (expired) throw new HttpError(410, "invite_expired", "This invite link has expired. Ask for a new one.");
  await requireRunning(db, workspaceId);

  const now = new Date().toISOString();
  const joined = await db
    .prepare(
      `INSERT INTO workspace_members (workspace_id, user_id, role, joined_at)
       SELECT ?2, ?1, 'member', ?4
       WHERE EXISTS (SELECT 1 FROM workspace_links WHERE workspace_id = ?2 AND code = ?5 AND expires_at > ?4)
         AND (SELECT COUNT(*) FROM workspace_members WHERE workspace_id = ?2) + ${RESERVED_SEATS("?4")}
           < (SELECT seat_limit FROM workspaces WHERE id = ?2)
         AND ${teamRuns("?2", "?4")}
       ON CONFLICT (workspace_id, user_id) DO NOTHING
       RETURNING user_id`,
    )
    .bind(user.id, workspaceId, user.email.trim().toLowerCase(), now, code)
    .first();
  if (!joined && !(await isMember(db, user.id, workspaceId))) {
    await readLink(db, code);
    await requireRunning(db, workspaceId);
    throw new HttpError(409, "seat_limit_reached", "This workspace has no open seats left.");
  }
  return getWorkspace(db, user.id, workspaceId);
}

async function isMember(db: D1Database, userId: string, workspaceId: string): Promise<boolean> {
  const row = await db
    .prepare("SELECT 1 FROM workspace_members WHERE workspace_id = ?1 AND user_id = ?2")
    .bind(workspaceId, userId)
    .first();
  return row !== null;
}

export async function acceptInvite(
  db: D1Database,
  user: User,
  workspaceId: string,
): Promise<WorkspaceDetail> {
  if (await isMember(db, user.id, workspaceId)) return getWorkspace(db, user.id, workspaceId);
  const now = new Date().toISOString();
  const email = user.email.trim().toLowerCase();
  const findInvite = () =>
    db
      .prepare(
        `SELECT id, expires_at FROM workspace_invites
         WHERE workspace_id = ?1 AND email = ?2 AND accepted_at IS NULL`,
      )
      .bind(workspaceId, email)
      .first<{ id: string; expires_at: string }>();
  const invite = await findInvite();
  if (!invite) throw new HttpError(404, "invite_not_found", "No invite found for your email.");
  if (invite.expires_at <= now) {
    throw new HttpError(410, "invite_expired", "This invite has expired. Ask for a new one.");
  }
  await requireRunning(db, workspaceId);

  // The invite is checked again here, as it may be revoked at this very moment.
  const [inserted] = await db.batch([
    db
      .prepare(
        `INSERT INTO workspace_members (workspace_id, user_id, role, joined_at)
         SELECT ?1, ?2, 'member', ?4 FROM workspace_invites i
         WHERE i.id = ?3 AND i.accepted_at IS NULL AND i.expires_at > ?4
           AND (SELECT COUNT(*) FROM workspace_members WHERE workspace_id = ?1)
             < (SELECT seat_limit FROM workspaces WHERE id = ?1)
           AND ${teamRuns("?1", "?4")}
         ON CONFLICT (workspace_id, user_id) DO NOTHING
         RETURNING user_id`,
      )
      .bind(workspaceId, user.id, invite.id, now),
    db
      .prepare(
        `UPDATE workspace_invites SET accepted_at = ?3
         WHERE id = ?1 AND accepted_at IS NULL
           AND EXISTS (SELECT 1 FROM workspace_members WHERE workspace_id = ?2 AND user_id = ?4)`,
      )
      .bind(invite.id, workspaceId, now, user.id),
  ]);

  if (!inserted?.results[0] && !(await isMember(db, user.id, workspaceId))) {
    if (!(await findInvite())) throw new HttpError(404, "invite_not_found", "This invite was withdrawn.");
    await requireRunning(db, workspaceId);
    throw new HttpError(409, "seat_limit_reached", "This workspace has no open seats left.");
  }
  return getWorkspace(db, user.id, workspaceId);
}

/**
 * Offers the team to a member, in place of any offer before. Nothing changes until they accept.
 * Also possible once the plan has ended, as a new owner with the Team plan gets the team going again.
 */
export async function offerTeam(
  db: D1Database,
  actorId: string,
  workspaceId: string,
  targetUserId: string,
): Promise<WorkspaceDetail> {
  await requireOwner(db, actorId, workspaceId, "hand it over");
  if (targetUserId === actorId) throw new HttpError(409, "already_owner", "You already own this team.");
  const now = new Date();
  const saved = await db
    .prepare(
      `INSERT INTO workspace_transfers (workspace_id, from_user_id, to_user_id, created_at, expires_at)
       SELECT ?1, ?2, ?3, ?4, ?5
       WHERE ${isOwner("?1", "?2")}
         AND EXISTS (SELECT 1 FROM workspace_members WHERE workspace_id = ?1 AND user_id = ?3)
       ON CONFLICT (workspace_id) DO UPDATE SET from_user_id = excluded.from_user_id,
         to_user_id = excluded.to_user_id, created_at = excluded.created_at, expires_at = excluded.expires_at
       RETURNING workspace_id`,
    )
    .bind(workspaceId, actorId, targetUserId, now.toISOString(), inviteEnd(now))
    .first();
  if (!saved) {
    await requireOwner(db, actorId, workspaceId, "hand it over");
    throw new HttpError(404, "member_not_found", "This person is no longer in the workspace.");
  }
  return getWorkspace(db, actorId, workspaceId);
}

/** The owner takes the offer back, or the member declines it. Repeating this is fine. */
export async function endOffer(db: D1Database, actorId: string, workspaceId: string): Promise<WorkspaceDetail> {
  await roleOf(db, actorId, workspaceId);
  await db
    .prepare("DELETE FROM workspace_transfers WHERE workspace_id = ?1 AND ?2 IN (from_user_id, to_user_id)")
    .bind(workspaceId, actorId)
    .run();
  return getWorkspace(db, actorId, workspaceId);
}

/**
 * Makes the member the owner, and the owner a member. Needs the member's own Team plan, as the team
 * runs on the plan of its owner. What the old owner sent out ends, as they may not invite any more:
 * they could have sent an invite to another address of their own.
 */
export async function acceptTeam(db: D1Database, user: User, workspaceId: string): Promise<WorkspaceDetail> {
  // Also the answer to a request that is repeated because its response got lost.
  if ((await roleOf(db, user.id, workspaceId)) === "owner") return getWorkspace(db, user.id, workspaceId);
  const now = new Date().toISOString();
  const offer = await db
    .prepare("SELECT * FROM workspace_transfers WHERE workspace_id = ?1 AND to_user_id = ?2")
    .bind(workspaceId, user.id)
    .first<TransferRow>();
  if (!offer) {
    // The same request, sent twice, may have been carried out since the role was read.
    if ((await roleOf(db, user.id, workspaceId)) === "owner") return getWorkspace(db, user.id, workspaceId);
    throw noOffer();
  }
  if (offer.expires_at <= now) {
    throw new HttpError(410, "transfer_expired", "This offer has expired. Ask the owner to make it again.");
  }
  if (user.plan !== "team") {
    throw new HttpError(402, "plan_required", "Owning a team needs the Team plan. Get it first, then accept.");
  }

  const isNowOwner = "EXISTS (SELECT 1 FROM workspaces WHERE id = ?1 AND owner_id = ?2)";
  const [changed] = await db.batch([
    // The offer is checked again here, as it may be taken back at this very moment.
    db
      .prepare(
        `UPDATE workspaces SET owner_id = ?2, updated_at = ?3
         WHERE id = ?1 AND ${planAt("?3", "?2")} = 'team'
           AND EXISTS (SELECT 1 FROM workspace_members WHERE workspace_id = ?1 AND user_id = ?2)
           AND EXISTS (SELECT 1 FROM workspace_transfers o WHERE o.workspace_id = ?1
             AND o.from_user_id = workspaces.owner_id AND o.to_user_id = ?2 AND o.expires_at > ?3)
         RETURNING id`,
      )
      .bind(workspaceId, user.id, now),
    db
      .prepare(
        `UPDATE workspace_members SET role = CASE WHEN user_id = ?2 THEN 'owner' ELSE 'member' END
         WHERE workspace_id = ?1 AND ${isNowOwner}`,
      )
      .bind(workspaceId, user.id),
    db
      .prepare(
        `DELETE FROM workspace_invites
         WHERE workspace_id = ?1 AND invited_by != ?2 AND accepted_at IS NULL AND ${isNowOwner}`,
      )
      .bind(workspaceId, user.id),
    db
      .prepare(`DELETE FROM workspace_links WHERE workspace_id = ?1 AND created_by != ?2 AND ${isNowOwner}`)
      .bind(workspaceId, user.id),
    db.prepare(`DELETE FROM workspace_transfers WHERE workspace_id = ?1 AND ${isNowOwner}`).bind(workspaceId, user.id),
  ]);
  if (!changed?.results[0] && (await roleOf(db, user.id, workspaceId)) !== "owner") throw noOffer();
  return getWorkspace(db, user.id, workspaceId);
}

function noOffer(): HttpError {
  return new HttpError(404, "transfer_not_found", "The owner took this offer back.");
}

/** Leads they shared stay in the pool. */
export async function removeMember(
  db: D1Database,
  actorId: string,
  workspaceId: string,
  targetUserId: string,
): Promise<WorkspaceDetail | null> {
  const actorRole = await roleOf(db, actorId, workspaceId);
  const target = await db
    .prepare("SELECT role FROM workspace_members WHERE workspace_id = ?1 AND user_id = ?2")
    .bind(workspaceId, targetUserId)
    .first<{ role: Role }>();
  if (!target) throw new HttpError(404, "member_not_found", "This person is no longer in the workspace.");
  if (target.role === "owner") {
    throw new HttpError(409, "cannot_remove_owner", "The owner cannot leave the team. Hand it over to a member first.");
  }
  const isLeaving = actorId === targetUserId;
  if (!isLeaving && actorRole !== "owner") {
    throw new HttpError(403, "forbidden", "Only the owner of the team can remove other members.");
  }

  const isGone = "NOT EXISTS (SELECT 1 FROM workspace_members WHERE workspace_id = ?1 AND user_id = ?2)";
  const statements = [
    // The roles are checked again here, as the team may be handed over at this very moment.
    db
      .prepare(
        `DELETE FROM workspace_members WHERE workspace_id = ?1 AND user_id = ?2 AND role != 'owner'
           AND (?2 = ?3 OR ${isOwner("?1", "?3")})`,
      )
      .bind(workspaceId, targetUserId, actorId),
    db
      .prepare(
        `DELETE FROM workspace_invites WHERE workspace_id = ?1 AND ${isGone}
           AND email = (SELECT lower(email) FROM users WHERE id = ?2)`,
      )
      .bind(workspaceId, targetUserId),
    db
      .prepare(`DELETE FROM workspace_transfers WHERE workspace_id = ?1 AND to_user_id = ?2 AND ${isGone}`)
      .bind(workspaceId, targetUserId),
  ];
  // Someone who was removed may know the open link, and could come straight back with it.
  if (!isLeaving) {
    statements.push(
      db.prepare(`DELETE FROM workspace_links WHERE workspace_id = ?1 AND ${isGone}`).bind(workspaceId, targetUserId),
    );
  }
  await db.batch(statements);
  if (await isMember(db, targetUserId, workspaceId)) {
    if (!isLeaving) await requireOwner(db, actorId, workspaceId, "remove other members");
    throw new HttpError(409, "cannot_remove_owner", "The owner cannot leave the team. Hand it over to a member first.");
  }

  return isLeaving ? null : getWorkspace(db, actorId, workspaceId);
}

/** Repeating this is fine. A lead that was merged into another one of the pool stays merged. */
export async function shareLeadWithWorkspace(
  db: D1Database,
  userId: string,
  workspaceId: string,
  leadId: string,
): Promise<SyncedLead> {
  await roleOf(db, userId, workspaceId);
  await requireRunning(db, workspaceId);

  const [updated] = await db.batch<SyncRow>([
    db
      .prepare(
        `UPDATE leads
         SET workspace_id = ?3,
             scanned_by = COALESCE(scanned_by, user_id),
             version = ${nextVersion("leads")}
         WHERE user_id = ?1 AND id = ?2 AND deleted_at IS NULL
           AND (workspace_id IS NULL OR workspace_id = ?3)
           AND EXISTS (SELECT 1 FROM workspace_members WHERE workspace_id = ?3 AND user_id = ?1)
           AND ${teamRuns("?3", "?4")}
           AND NOT EXISTS (
             SELECT 1 FROM workspace_lead_merges m
             JOIN leads k ON k.user_id = m.kept_user_id AND k.id = m.kept_lead_id
             WHERE m.workspace_id = ?3 AND m.user_id = ?1 AND m.lead_id = ?2
               AND k.workspace_id = ?3 AND k.deleted_at IS NULL)
         RETURNING *`,
      )
      .bind(userId, leadId, workspaceId, new Date().toISOString()),
    // Back in the pool on its own, after the lead it was merged into has gone.
    db
      .prepare(
        `DELETE FROM workspace_lead_merges
         WHERE workspace_id = ?3 AND user_id = ?1 AND lead_id = ?2
           AND EXISTS (SELECT 1 FROM leads WHERE user_id = ?1 AND id = ?2 AND workspace_id = ?3)`,
      )
      .bind(userId, leadId, workspaceId),
  ]);
  const row = updated?.results[0];
  if (row) return leads.toItem(row);

  const lead = await db
    .prepare("SELECT workspace_id FROM leads WHERE user_id = ?1 AND id = ?2 AND deleted_at IS NULL")
    .bind(userId, leadId)
    .first<{ workspace_id: string | null }>();
  if (!lead) throw new HttpError(404, "lead_not_found", "Lead not found.");
  await roleOf(db, userId, workspaceId);
  await requireRunning(db, workspaceId);
  if (lead.workspace_id) {
    throw new HttpError(409, "shared_elsewhere", "This lead is already shared with another workspace.");
  }
  throw new HttpError(409, "already_merged", "This lead was merged into another one of the team.");
}

/**
 * Takes a lead out of the pool. It stays in the list of the person who scanned it. Whoever
 * scanned it only withdraws their own scan, so copies of teammates that were merged into it come
 * back. An owner who removes the lead of somebody else removes the contact as a whole, which needs a
 * running team. One's own scan can always be withdrawn.
 */
export async function unshareLead(
  db: D1Database,
  actorId: string,
  workspaceId: string,
  scannerId: string,
  leadId: string,
): Promise<void> {
  const isOwn = actorId === scannerId;
  if (isOwn) await roleOf(db, actorId, workspaceId);
  else {
    await requireOwner(db, actorId, workspaceId, "remove leads of others");
    await requireRunning(db, workspaceId);
  }
  const isInPool = "EXISTS (SELECT 1 FROM leads WHERE user_id = ?1 AND id = ?2 AND workspace_id = ?3)";
  const withdrawal = [
    returnMergedLeads(db, scannerId, leadId, { workspaceId }),
    db
      .prepare(
        `DELETE FROM workspace_lead_merges
         WHERE kept_user_id = ?1 AND kept_lead_id = ?2 AND workspace_id = ?3 AND ${isInPool}`,
      )
      .bind(scannerId, leadId, workspaceId),
  ];
  await db.batch([
    ...(isOwn ? withdrawal : []),
    db
      .prepare(
        `UPDATE leads SET workspace_id = NULL, version = ${nextVersion("leads")}
         WHERE user_id = ?1 AND id = ?2 AND workspace_id = ?3`,
      )
      .bind(scannerId, leadId, workspaceId),
  ]);
}

/** The voice notes of the leads in ?12, each once, oldest first. Above the limit, the newest stay. */
const JOINED_VOICE_NOTES = `SELECT CASE WHEN COUNT(*) > 0 THEN json_group_array(json(note)) END FROM (
  SELECT note, time FROM (
    SELECT n.value AS note, json_extract(n.value, '$.createdAt') AS time
    FROM json_each(?12) j
    JOIN leads l ON l.user_id = json_extract(j.value, '$.scannedBy') AND l.id = json_extract(j.value, '$.id')
    JOIN json_each(CASE WHEN json_valid(l.voice_notes) THEN l.voice_notes ELSE '[]' END) n
    GROUP BY json_extract(n.value, '$.id') ORDER BY time DESC LIMIT ${MAX_VOICE_NOTES_PER_LEAD})
  ORDER BY time)`;

/**
 * Puts the given fields on one lead of the pool and takes its duplicates out of it. All or
 * nothing: if any of the leads changed since the user saw them, nothing happens.
 *
 * The kept lead syncs to the person who scanned it, so it must be a current member's: somebody
 * who has left may not get what teammates wrote down.
 */
export async function mergeLeads(
  db: D1Database,
  actorId: string,
  workspaceId: string,
  { keep, duplicates, fields }: WorkspaceMergeInput,
): Promise<void> {
  await requireOwner(db, actorId, workspaceId, "merge leads");
  await requireRunning(db, workspaceId);
  leads.check?.(fields);
  if (!(await isMember(db, keep.scannedBy, workspaceId))) {
    throw new HttpError(409, "scanner_left", "Keep a lead of someone who is still in the team.");
  }
  const mergeId = newId();
  const now = new Date().toISOString();
  const all = [keep, ...duplicates];
  const isMerged = `EXISTS (SELECT 1 FROM workspace_lead_merges WHERE merge_id = ?3)`;

  const results = await db.batch([
    db
      .prepare(
        `WITH given AS (
           SELECT l.user_id, l.id FROM json_each(?7) j
           JOIN leads l ON l.user_id = json_extract(j.value, '$.scannedBy')
             AND l.id = json_extract(j.value, '$.id') AND l.version = json_extract(j.value, '$.version')
           WHERE l.workspace_id = ?1 AND l.deleted_at IS NULL)
         INSERT INTO workspace_lead_merges
           (workspace_id, user_id, lead_id, kept_user_id, kept_lead_id, merge_id, merged_by, merged_at)
         SELECT ?1, user_id, id, ?2, ?3, ?4, ?5, ?6 FROM given
         WHERE (SELECT COUNT(*) FROM given) = ?8 AND NOT (user_id = ?2 AND id = ?3)
           AND ${isOwner("?1", "?5")} AND ${teamRuns("?1", "?6")}
           AND EXISTS (SELECT 1 FROM workspace_members WHERE workspace_id = ?1 AND user_id = ?2)
         ON CONFLICT (workspace_id, user_id, lead_id) DO UPDATE SET kept_user_id = excluded.kept_user_id,
           kept_lead_id = excluded.kept_lead_id, merge_id = excluded.merge_id,
           merged_by = excluded.merged_by, merged_at = excluded.merged_at`,
      )
      .bind(workspaceId, keep.scannedBy, keep.id, mergeId, actorId, now, JSON.stringify(all), all.length),
    db
      .prepare(
        `UPDATE leads SET version = ${nextVersion("leads")}, updated_at = MAX(updated_at, ?4),
           name = ?5, phone = ?6, email = ?7, company = ?8, website = ?9, notes = ?10, status = ?11,
           voice_notes = (${JOINED_VOICE_NOTES})
         WHERE user_id = ?1 AND id = ?2 AND ${isMerged}
         RETURNING id`,
      )
      .bind(
        keep.scannedBy, keep.id, mergeId, now,
        fields.name, fields.phone, fields.email, fields.company, fields.website, fields.notes, fields.status,
        JSON.stringify(all),
      ),
    ...duplicates.flatMap(({ scannedBy, id }) => [
      db
        .prepare(
          `UPDATE leads SET workspace_id = NULL, version = ${nextVersion("leads")}
           WHERE user_id = ?1 AND id = ?2 AND ${isMerged}`,
        )
        .bind(scannedBy, id, mergeId),
      // What was merged into the duplicate before now belongs to the kept lead.
      db
        .prepare(
          `UPDATE workspace_lead_merges SET kept_user_id = ?4, kept_lead_id = ?5
           WHERE workspace_id = ?6 AND kept_user_id = ?1 AND kept_lead_id = ?2 AND ${isMerged}`,
        )
        .bind(scannedBy, id, mergeId, keep.scannedBy, keep.id, workspaceId),
    ]),
  ]);
  if (!results[1]?.results[0]) {
    throw new HttpError(409, "leads_changed", "These leads changed in the meantime. Check them again.");
  }
}

type PoolRow = SyncRow & { scanner_name: string; event_name: string | null };

export async function listWorkspaceLeads(
  db: D1Database,
  userId: string,
  workspaceId: string,
  scannedBy: string | null,
): Promise<WorkspaceLead[]> {
  await roleOf(db, userId, workspaceId);

  const { results } = await db
    .prepare(
      `SELECT l.*, COALESCE(NULLIF(u.name, ''), u.email) AS scanner_name, e.name AS event_name
       FROM leads l
       JOIN users u ON u.id = l.user_id
       LEFT JOIN events e ON e.user_id = l.user_id AND e.id = l.event_id AND e.deleted_at IS NULL
       WHERE l.workspace_id = ?1 AND l.deleted_at IS NULL
         AND (?2 IS NULL OR COALESCE(l.scanned_by, l.user_id) = ?2)
       ORDER BY l.updated_at DESC`,
    )
    .bind(workspaceId, scannedBy)
    .all<PoolRow>();
  const { results: merges } = await db
    .prepare(
      `SELECT m.user_id, m.lead_id, m.kept_user_id, m.kept_lead_id, COALESCE(NULLIF(u.name, ''), u.email) AS name
       FROM workspace_lead_merges m JOIN users u ON u.id = m.user_id
       WHERE m.workspace_id = ?1 ORDER BY m.merged_at`,
    )
    .bind(workspaceId)
    .all<{ user_id: string; lead_id: string; kept_user_id: string; kept_lead_id: string; name: string }>();
  const mergedInto = new Map<string, WorkspaceLead["mergedFrom"]>();
  for (const { kept_user_id, kept_lead_id, user_id, lead_id, name } of merges) {
    const key = `${kept_user_id}/${kept_lead_id}`;
    mergedInto.set(key, [...(mergedInto.get(key) ?? []), { userId: user_id, name, leadId: lead_id }]);
  }
  return results.map((row) => ({
    ...leads.toItem(row),
    scannedByName: row.scanner_name,
    eventName: row.event_name,
    mergedFrom: mergedInto.get(`${row.user_id}/${row.id}`) ?? [],
  }));
}

interface TransferRow {
  from_user_id: string;
  to_user_id: string;
  expires_at: string;
}

/** `viewerId` gets to see an open offer of the team only if they made it or it is for them. */
async function hydrateWorkspace(db: D1Database, row: WorkspaceRow, viewerId: string): Promise<WorkspaceDetail> {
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
  const offer = await db
    .prepare(
      `SELECT to_user_id, expires_at FROM workspace_transfers
       WHERE workspace_id = ?1 AND from_user_id = ?2 AND expires_at > ?3 AND ?4 IN (from_user_id, to_user_id)`,
    )
    .bind(row.id, row.owner_id, new Date().toISOString(), viewerId)
    .first<TransferRow>();
  return {
    id: row.id,
    name: row.name,
    ownerId: row.owner_id,
    plan: row.owner_plan,
    seatLimit: row.seat_limit,
    memberCount: members.length,
    members: members.map(toMember),
    transfer: offer && { toUserId: offer.to_user_id, expiresAt: offer.expires_at },
    createdAt: row.created_at,
  };
}
