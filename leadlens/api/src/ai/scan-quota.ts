import type { EventAiSummary, EventPosterExtraction, LeadScore, ScanQuota } from "@leadlens/shared";
import { planAt, startOfNextMonth, teamRuns } from "../billing/entitlement";
import { HttpError } from "../http";
import type { Env } from "../router";
import type { CardReading } from "./answer";

export interface StoredLeadScore {
  kind: "score_lead";
  score: LeadScore;
  profileHash: string;
}

export interface StoredEventPoster {
  kind: "event_poster";
  event: EventPosterExtraction;
  unclear: Array<keyof EventPosterExtraction>;
}

export interface StoredEventSummary {
  kind: "event_summary";
  summary: EventAiSummary;
}

export type StoredScanResult =
  | CardReading
  | StoredLeadScore
  | StoredEventPoster
  | StoredEventSummary;

export function isStoredCardReading(value: StoredScanResult): value is CardReading {
  return !("kind" in value);
}

export function isStoredLeadScore(value: StoredScanResult): value is StoredLeadScore {
  return "kind" in value && value.kind === "score_lead";
}

export function isStoredEventPoster(value: StoredScanResult): value is StoredEventPoster {
  return "kind" in value && value.kind === "event_poster";
}

export function isStoredEventSummary(value: StoredScanResult): value is StoredEventSummary {
  return "kind" in value && value.kind === "event_summary";
}

/**
 * The AI answered, but refused or gave something unusable. That costs as much as a good answer, so
 * it counts. An AI that is down, slow or throttled throws a plain HttpError and does not count.
 */
export class CountedFailure extends HttpError {
  withQuota(quota: ScanQuota): CountedFailure {
    return new CountedFailure(this.status, this.code, this.message, { quota });
  }
}

/** What a counted failure keeps in `result`, to answer a repeated request the same way. */
interface StoredFailure {
  kind: "failure";
  status: number;
  code: string;
  message: string;
  /** What the AI was asked about, if the same id may ask about something else later. */
  input?: string;
}

/** Longer than a scan can take. A pending scan older than this was cut off. */
const PENDING_MS = 90_000;

export interface AiPool {
  poolUserId: string;
  shared: boolean;
  teamName?: string;
}

export type Reservation =
  | { kind: "reserved"; quota: ScanQuota; startedAt: string; poolUserId: string }
  | { kind: "done"; quota: ScanQuota; reading: StoredScanResult }
  | { kind: "pending" }
  | { kind: "limit"; quota: ScanQuota };

interface StateRow {
  used: number;
  quota: number;
  pool_valid: number;
  status: string | null;
  started_at: string | null;
  result: string | null;
}

/**
 * True for a row of `scans` that counts: done, still running at `oldest`, or failed with a stored
 * failure. Failed rows without one were given back.
 */
const countsAsUsed = (scans: string, oldest: string) =>
  `(${scans}.status = 'done' OR (${scans}.status = 'failed' AND ${scans}.result IS NOT NULL)
    OR (${scans}.status = 'pending' AND ${scans}.started_at > ${oldest}))`;

/** Counts every scan charged to ?6 in period ?3. */
const USED = `(SELECT COUNT(*) FROM scans WHERE COALESCE(pool_user_id, user_id) = ?6 AND period = ?3
  AND ${countsAsUsed("scans", "?5")})`;
/** Monthly scan limit of pool owner ?6 at time ?4. */
const LIMIT = `(SELECT scans_per_month FROM plans WHERE id = ${planAt("?4", "?6")})`;
/** True when ?6 is the caller ?1, or ?1 belongs to a running team owned by ?6 (with workspaces enabled). */
const POOL_VALID = `(?6 = ?1 OR (
  ?7 = 1 AND EXISTS (
    SELECT 1 FROM workspace_members m
    JOIN workspaces w ON w.id = m.workspace_id
    WHERE m.user_id = ?1 AND w.owner_id = ?6 AND ${teamRuns("w.id", "?4")}
  )
))`;

/**
 * Picks which monthly AI quota pool pays for `userId`:
 * - Their own pool if their plan includes AI scans (`scans_per_month > 0`).
 * - Otherwise, when workspaces are enabled, the running team owner's pool with the most scans left.
 * - Otherwise, their own free pool (limit 0).
 */
export async function resolveAiPool(env: Env, userId: string, now: Date = new Date()): Promise<AiPool> {
  const startedAt = now.toISOString();
  const ownLimit = await env.DB.prepare(
    `SELECT (SELECT scans_per_month FROM plans WHERE id = ${planAt("?2", "?1")}) AS quota`,
  )
    .bind(userId, startedAt)
    .first<{ quota: number }>();

  if ((ownLimit?.quota ?? 0) > 0 || env.WORKSPACES_ENABLED !== "true") {
    return { poolUserId: userId, shared: false };
  }

  const period = startedAt.slice(0, 7);
  const oldest = new Date(now.getTime() - PENDING_MS).toISOString();
  const team = await env.DB.prepare(
    `SELECT w.owner_id AS ownerId, w.name AS teamName,
       (SELECT scans_per_month FROM plans WHERE id = ${planAt("?2", "w.owner_id")}) AS quota,
       (SELECT COUNT(*) FROM scans s
        WHERE COALESCE(s.pool_user_id, s.user_id) = w.owner_id AND s.period = ?3
          AND ${countsAsUsed("s", "?4")}) AS used
     FROM workspace_members m
     JOIN workspaces w ON w.id = m.workspace_id
     WHERE m.user_id = ?1 AND w.owner_id != ?1 AND ${teamRuns("w.id", "?2")}
     ORDER BY (quota - used) DESC, m.joined_at ASC, w.id ASC
     LIMIT 1`,
  )
    .bind(userId, startedAt, period, oldest)
    .first<{ ownerId: string; teamName: string; quota: number; used: number }>();

  if (team && team.quota > 0) {
    return { poolUserId: team.ownerId, shared: true, teamName: team.teamName };
  }
  return { poolUserId: userId, shared: false };
}

function toQuota(used: number, limit: number, now: Date, pool: AiPool): ScanQuota {
  return {
    used,
    limit,
    resetsAt: startOfNextMonth(now),
    ...(pool.shared ? { shared: true, ...(pool.teamName ? { teamName: pool.teamName } : {}) } : {}),
  };
}

/**
 * Takes one scan from the active quota pool (the user's own, or their running team owner's).
 * Counting, membership verification, and adding happen in one statement so parallel requests
 * cannot go over the limit and a revoked member or lapsed owner plan blocks immediately.
 * The same scan id for the same user never takes two: a counted failure is thrown again, without
 * asking the AI. Only if it was about another `input` is the id free for a new scan.
 */
export async function reserveScan(env: Env, userId: string, id: string, input?: string): Promise<Reservation> {
  const now = new Date();
  const pool = await resolveAiPool(env, userId, now);
  const startedAt = now.toISOString();
  const oldest = new Date(now.getTime() - PENDING_MS).toISOString();
  const wsEnabled = env.WORKSPACES_ENABLED === "true" ? 1 : 0;
  const values = [userId, id, startedAt.slice(0, 7), startedAt, oldest, pool.poolUserId, wsEnabled];

  const [, added, state] = await env.DB.batch<StateRow>([
    // The old failure stays counted under another id, which no client can send.
    env.DB.prepare(
      `UPDATE scans SET id = id || ':' || started_at
       WHERE user_id = ?1 AND id = ?2 AND status = 'failed' AND json_extract(result, '$.input') <> ?3`,
    ).bind(userId, id, input ?? null),
    dbPrepareInsert(env.DB, values),
    env.DB.prepare(
      `SELECT ${USED} AS used, ${LIMIT} AS quota, ${POOL_VALID} AS pool_valid,
              scan.status, scan.started_at, scan.result
       FROM (SELECT 1) LEFT JOIN scans scan ON scan.user_id = ?1 AND scan.id = ?2`,
    ).bind(...values),
  ]);
  const row = state!.results[0]!;
  if (added!.results.length > 0) {
    return { kind: "reserved", quota: toQuota(row.used, row.quota, now, pool), startedAt, poolUserId: pool.poolUserId };
  }
  if (row.status === "done") {
    return {
      kind: "done",
      quota: toQuota(row.used, row.quota, now, pool),
      reading: JSON.parse(row.result!) as StoredScanResult,
    };
  }
  if (row.status === "failed" && row.result) {
    const { status, code, message } = JSON.parse(row.result) as StoredFailure;
    throw new CountedFailure(status, code, message).withQuota(toQuota(row.used, row.quota, now, pool));
  }
  if (row.status === "pending" && row.started_at! > oldest) return { kind: "pending" };
  if (row.pool_valid === 0) {
    return { kind: "limit", quota: { used: 0, limit: 0, resetsAt: startOfNextMonth(now) } };
  }
  return { kind: "limit", quota: toQuota(row.used, row.quota, now, pool) };
}

function dbPrepareInsert(db: D1Database, values: Array<string | number>): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO scans (user_id, id, period, status, started_at, pool_user_id)
       SELECT ?1, ?2, ?3, 'pending', ?4, ?6
       WHERE ${USED} < ${LIMIT} AND ${POOL_VALID}
       ON CONFLICT (user_id, id) DO UPDATE
         SET period = excluded.period,
             status = 'pending',
             started_at = excluded.started_at,
             pool_user_id = excluded.pool_user_id
         WHERE (scans.status = 'failed' AND scans.result IS NULL)
           OR (scans.status = 'pending' AND scans.started_at <= ?5)
       RETURNING id`,
    )
    .bind(...values);
}

/**
 * Keeps the result or the counted failure, or gives the scan back if there is neither. Does
 * nothing if the request was given up on and repeated meanwhile.
 */
export async function settleScan(
  db: D1Database,
  userId: string,
  id: string,
  startedAt: string,
  outcome: StoredScanResult | CountedFailure | null,
  input?: string,
): Promise<void> {
  const failure: StoredFailure | null =
    outcome instanceof CountedFailure
      ? { kind: "failure", status: outcome.status, code: outcome.code, message: outcome.message, input }
      : null;
  const status = outcome && !failure ? "done" : "failed";
  const result = failure ?? outcome;
  await db
    .prepare(
      `UPDATE scans SET status = ?4, result = ?5
       WHERE user_id = ?1 AND id = ?2 AND started_at = ?3 AND status = 'pending'`,
    )
    .bind(userId, id, startedAt, status, result && JSON.stringify(result))
    .run();
}

/** Current calendar month's AI scan usage for the user's active pool without reserving a scan. */
export async function getScanQuota(env: Env, userId: string): Promise<ScanQuota> {
  const now = new Date();
  const pool = await resolveAiPool(env, userId, now);
  const startedAt = now.toISOString();
  const oldest = new Date(now.getTime() - PENDING_MS).toISOString();
  const row = await env.DB.prepare(
    `SELECT (SELECT COUNT(*) FROM scans WHERE COALESCE(pool_user_id, user_id) = ?1 AND period = ?2
       AND ${countsAsUsed("scans", "?4")}) AS used,
     (SELECT scans_per_month FROM plans WHERE id = ${planAt("?3", "?1")}) AS quota`,
  )
    .bind(pool.poolUserId, startedAt.slice(0, 7), startedAt, oldest)
    .first<{ used: number; quota: number }>();
  return toQuota(row?.used ?? 0, row?.quota ?? 0, now, pool);
}
