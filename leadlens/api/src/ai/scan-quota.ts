import type { LeadScore, ScanQuota } from "@leadlens/shared";
import { planAt } from "../billing/entitlement";
import type { CardReading } from "./answer";

export interface StoredLeadScore {
  kind: "score_lead";
  score: LeadScore;
  profileHash: string;
}

export type StoredScanResult = CardReading | StoredLeadScore;

export function isStoredLeadScore(value: StoredScanResult): value is StoredLeadScore {
  return "kind" in value && value.kind === "score_lead";
}

/** Longer than a scan can take. A pending scan older than this was cut off. */
const PENDING_MS = 90_000;

export type Reservation =
  | { kind: "reserved"; quota: ScanQuota; startedAt: string }
  | { kind: "done"; quota: ScanQuota; reading: StoredScanResult }
  | { kind: "pending" }
  | { kind: "limit"; quota: ScanQuota };

interface StateRow {
  used: number;
  quota: number;
  status: string | null;
  started_at: string | null;
  result: string | null;
}

/** ?1 user, ?2 scan, ?3 month, ?4 now, ?5 start of the oldest scan that can still be running. */
const USED = `(SELECT COUNT(*) FROM scans WHERE user_id = ?1 AND period = ?3
  AND (status = 'done' OR (status = 'pending' AND started_at > ?5)))`;
const LIMIT = `(SELECT scans_per_month FROM plans WHERE id = ${planAt("?4")})`;

/**
 * Takes one scan from the month's quota. Counting and adding are one statement, so parallel
 * requests cannot go over the limit. The same id never takes two.
 */
export async function reserveScan(db: D1Database, userId: string, id: string): Promise<Reservation> {
  const now = new Date();
  const startedAt = now.toISOString();
  const oldest = new Date(now.getTime() - PENDING_MS).toISOString();
  const values = [userId, id, startedAt.slice(0, 7), startedAt, oldest];
  const [added, state] = await db.batch<StateRow>([
    db
      .prepare(
        `INSERT INTO scans (user_id, id, period, status, started_at)
         SELECT ?1, ?2, ?3, 'pending', ?4 WHERE ${USED} < ${LIMIT}
         ON CONFLICT (user_id, id) DO UPDATE
           SET period = excluded.period, status = 'pending', started_at = excluded.started_at
           WHERE scans.status = 'failed' OR (scans.status = 'pending' AND scans.started_at <= ?5)
         RETURNING id`,
      )
      .bind(...values),
    db
      .prepare(
        `SELECT ${USED} AS used, ${LIMIT} AS quota, scan.status, scan.started_at, scan.result
         FROM (SELECT 1) LEFT JOIN scans scan ON scan.user_id = ?1 AND scan.id = ?2`,
      )
      .bind(...values),
  ]);
  const row = state!.results[0]!;
  const quota = { used: row.used, limit: row.quota, resetsAt: startOfNextMonth(now) };
  if (added!.results.length > 0) return { kind: "reserved", quota, startedAt };
  if (row.status === "done") return { kind: "done", quota, reading: JSON.parse(row.result!) as StoredScanResult };
  if (row.status === "pending" && row.started_at! > oldest) return { kind: "pending" };
  return { kind: "limit", quota };
}

/**
 * Keeps the result, or gives the scan back if there is none. Does nothing if the request was
 * given up on and repeated meanwhile.
 */
export async function settleScan(
  db: D1Database,
  userId: string,
  id: string,
  startedAt: string,
  reading: StoredScanResult | null,
): Promise<void> {
  await db
    .prepare(
      `UPDATE scans SET status = ?4, result = ?5
       WHERE user_id = ?1 AND id = ?2 AND started_at = ?3 AND status = 'pending'`,
    )
    .bind(userId, id, startedAt, reading ? "done" : "failed", reading && JSON.stringify(reading))
    .run();
}

/** Current calendar month's AI scan usage without reserving a scan. */
export async function getScanQuota(db: D1Database, userId: string): Promise<ScanQuota> {
  const now = new Date();
  const startedAt = now.toISOString();
  const oldest = new Date(now.getTime() - PENDING_MS).toISOString();
  const row = await db
    .prepare(
      `SELECT (SELECT COUNT(*) FROM scans WHERE user_id = ?1 AND period = ?2
         AND (status = 'done' OR (status = 'pending' AND started_at > ?4))) AS used,
       (SELECT scans_per_month FROM plans WHERE id = ${planAt("?3")}) AS quota`,
    )
    .bind(userId, startedAt.slice(0, 7), startedAt, oldest)
    .first<{ used: number; quota: number }>();
  return { used: row?.used ?? 0, limit: row?.quota ?? 0, resetsAt: startOfNextMonth(now) };
}

function startOfNextMonth(now: Date): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1)).toISOString();
}
