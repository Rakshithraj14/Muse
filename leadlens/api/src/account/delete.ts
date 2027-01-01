import type { OwnedTeam } from "@leadlens/shared";
import { HttpError } from "../http";
import { decryptRefreshToken } from "../mail/crypto";
import { revokeGmailToken } from "../mail/gmail-oauth";
import { removeAllPhotos } from "../media/photo-storage";
import type { Env } from "../router";

/**
 * Teams that would vanish for other people, unless the user has said so for them. ?1 is the user,
 * ?2 the ids of the teams that may go.
 */
const TEAMS_IN_THE_WAY = `SELECT w.id, w.name,
    (SELECT COUNT(*) FROM workspace_members WHERE workspace_id = w.id) AS memberCount
  FROM workspaces w
  WHERE w.owner_id = ?1 AND w.id NOT IN (SELECT value FROM json_each(?2))
    AND EXISTS (SELECT 1 FROM workspace_members WHERE workspace_id = w.id AND user_id != ?1)`;
const MAY_GO = `NOT EXISTS (${TEAMS_IN_THE_WAY})`;

/** The team of a lead (from the outer query) that was merged into one of the user's shared leads. */
const MERGED_INTO_MINE = `SELECT m.workspace_id FROM workspace_lead_merges m
  JOIN leads k ON k.user_id = m.kept_user_id AND k.id = m.kept_lead_id AND k.workspace_id = m.workspace_id
  JOIN workspace_members w ON w.workspace_id = m.workspace_id AND w.user_id = m.user_id
  WHERE m.user_id = leads.user_id AND m.lead_id = leads.id AND m.kept_user_id = ?1 AND k.deleted_at IS NULL`;

/**
 * Removes the user and everything about them for good. Repeating it is fine, also at the same moment.
 *
 * Photos go first: once the account is gone, nobody could ask for them to be removed again. If that
 * fails, the account stays, and the user can try once more.
 */
export async function deleteAccount(env: Env, userId: string, teamsToDelete: string[]): Promise<void> {
  const db = env.DB;
  const teams = JSON.stringify(teamsToDelete);
  await requireNoTeams(db, userId, teams);
  await removeAllPhotos(env, userId);

  // Best-effort revocation of any stored Gmail OAuth grant before the row cascades away.
  const gmailRow = await db
    .prepare("SELECT encrypted_refresh_token FROM gmail_connections WHERE user_id = ?1")
    .bind(userId)
    .first<{ encrypted_refresh_token: string }>();
  if (gmailRow) {
    try {
      await revokeGmailToken(await decryptRefreshToken(env, gmailRow.encrypted_refresh_token, userId));
    } catch {
      // Never block account deletion if Google or the encryption key is unavailable.
    }
  }

  // Each statement checks the teams again, as somebody may join one at this very moment.
  await db.batch([
    // What teammates scanned was merged into leads that go now. It returns to the team, as they
    // never withdrew it. Copies of people who have left stay personal.
    db
      .prepare(
        `UPDATE leads SET
           workspace_id = (${MERGED_INTO_MINE} LIMIT 1),
           version = (SELECT MAX(version) + 1 FROM leads own WHERE own.user_id = leads.user_id)
         WHERE workspace_id IS NULL AND deleted_at IS NULL AND user_id != ?1
           AND EXISTS (${MERGED_INTO_MINE}) AND ${MAY_GO}`,
      )
      .bind(userId, teams),
    // These rows are not tied to the user in the database, so they would stay.
    db
      .prepare(`UPDATE workspace_lead_merges SET merged_by = '' WHERE merged_by = ?1 AND ${MAY_GO}`)
      .bind(userId, teams),
    db
      .prepare(
        `DELETE FROM workspace_invites
         WHERE email = (SELECT lower(email) FROM users WHERE id = ?1) AND ${MAY_GO}`,
      )
      .bind(userId, teams),
    db
      .prepare(
        `DELETE FROM refunds
         WHERE payment_id IN (
           SELECT payment_id FROM payment_orders WHERE user_id = ?1
           UNION SELECT e.payment_id FROM extra_payments e JOIN payment_orders o ON o.id = e.order_id
             WHERE o.user_id = ?1) AND ${MAY_GO}`,
      )
      .bind(userId, teams),
    // Everything else belongs to the user or their teams, and goes with them. Extra payments go with their order.
    db.prepare(`DELETE FROM users WHERE id = ?1 AND ${MAY_GO}`).bind(userId, teams),
  ]);

  if (await db.prepare("SELECT 1 FROM users WHERE id = ?1").bind(userId).first()) {
    await requireNoTeams(db, userId, teams);
    throw new HttpError(503, "busy", "Please try again shortly.", {}, { "Retry-After": "1" });
  }
  // An upload that was under way may have finished since.
  await removeAllPhotos(env, userId).catch((error: unknown) => {
    console.error(`Photos of deleted user ${userId} may be left under leads/${userId}/. Please remove them.`, error);
  });
}

async function requireNoTeams(db: D1Database, userId: string, teams: string): Promise<void> {
  const { results } = await db.prepare(TEAMS_IN_THE_WAY).bind(userId, teams).all<OwnedTeam>();
  if (results.length === 0) return;
  throw new HttpError(
    409,
    "owns_teams",
    "You own a team with other people in it. Hand it over first, or choose to delete it for everyone.",
    { teams: results },
  );
}
