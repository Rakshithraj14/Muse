import type { Entitlements, Plan, PlanInfo, User } from "@leadlens/shared";
import { currentMonthlyCycle } from "@leadlens/shared/scan-cycle";
import { HttpError } from "../http";
import type { Env } from "../router";

/**
 * SQL for the plan a user has at a moment. `now` names the parameter with the time, and `user` the
 * one with the user, or a column. Everything that depends on the plan uses this, so it is never out of date.
 */
export function planAt(now: string, user = "?1"): string {
  return `(SELECT CASE
      WHEN s.period_end > ${now} THEN s.plan
      WHEN s.next_period_end > ${now} THEN s.next_plan
      ELSE u.plan END
    FROM users u LEFT JOIN subscriptions s ON s.user_id = u.id WHERE u.id = ${user})`;
}

/**
 * SQL for whether a team runs at a moment: only while its owner has the Team plan. Otherwise its
 * members can still read and export, but add nothing. Nothing has to run when the plan ends.
 */
export function teamRuns(workspace: string, now: string): string {
  return `EXISTS (SELECT 1 FROM workspaces t WHERE t.id = ${workspace} AND ${planAt(now, "t.owner_id")} = 'team')`;
}

/** What the user may do right now, and how much of the free scans is used in their current monthly cycle. */
export async function findEntitlements(env: Env, user: User): Promise<Entitlements> {
  const now = new Date();
  const time = now.toISOString();
  const cycle = ocrCycleForUser(user, now);
  const row = await env.DB.prepare(
    `SELECT
       EXISTS (SELECT 1 FROM workspace_members m WHERE m.user_id = ?1 AND ${teamRuns("m.workspace_id", "?2")}) AS in_team,
       (SELECT ocr_scans_per_month FROM plans WHERE id = ?3) AS ocr_limit,
       (SELECT COUNT(*) FROM ocr_scans WHERE user_id = ?1 AND created_at >= ?4 AND created_at < ?5) AS ocr_used`,
  )
    .bind(user.id, time, user.plan, cycle.start, cycle.resetsAt)
    .first<{ in_team: number; ocr_limit: number | null; ocr_used: number }>();
  const hasTeamAccess = env.WORKSPACES_ENABLED === "true" && row!.in_team === 1;
  return {
    plan: user.plan,
    hasTeamAccess,
    ocr: {
      used: row!.ocr_used,
      limit: hasTeamAccess ? null : row!.ocr_limit,
      resetsAt: cycle.resetsAt,
    },
  };
}

/** Writing to leads by mail or WhatsApp, for a paid plan of one's own or as part of a running team. */
export async function requireOutreach(env: Env, user: User): Promise<void> {
  if (user.plan !== "free" || (await findEntitlements(env, user)).hasTeamAccess) return;
  throw new HttpError(402, "plan_required", "Follow-up mail is part of the paid plans.");
}

/**
 * Counts one photo that was read on the device. Counting and adding are one statement, so parallel
 * requests cannot go over the limit. The same id counts once, also in a later cycle.
 */
export async function countOcrScan(env: Env, user: User, id: string): Promise<Entitlements> {
  const { ocr } = await findEntitlements(env, user);
  if (ocr.limit !== null) {
    const now = new Date();
    const time = now.toISOString();
    const cycle = ocrCycleForUser(user, now);
    const [added, known] = await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO ocr_scans (user_id, id, period, created_at)
         SELECT ?1, ?2, ?3, ?4
         WHERE (SELECT COUNT(*) FROM ocr_scans WHERE user_id = ?1 AND created_at >= ?5 AND created_at < ?6) < ?7
         ON CONFLICT (user_id, id) DO NOTHING RETURNING id`,
      ).bind(user.id, id, time.slice(0, 7), time, cycle.start, cycle.resetsAt, ocr.limit),
      env.DB.prepare("SELECT 1 FROM ocr_scans WHERE user_id = ?1 AND id = ?2").bind(user.id, id),
    ]);
    if (added!.results.length === 0 && known!.results.length === 0) {
      throw new HttpError(402, "ocr_limit_reached", `All ${ocr.limit} free card scans for this cycle are used.`, {
        entitlements: await findEntitlements(env, user),
      });
    }
  }
  return findEntitlements(env, user);
}

function ocrCycleForUser(user: User, now: Date) {
  if (!user.createdAt || !Number.isFinite(Date.parse(user.createdAt))) {
    console.warn(`User ${user.id} has missing or invalid createdAt; falling back to calendar month for OCR quota.`);
  }
  return currentMonthlyCycle(user.createdAt, now);
}

export function startOfNextMonth(now: Date): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1)).toISOString();
}

interface PlanRow {
  id: Plan;
  name: string;
  scans_per_month: number;
  ocr_scans_per_month: number | null;
  price_paise: number | null;
}

export async function listPlans(db: D1Database): Promise<PlanInfo[]> {
  const { results } = await db.prepare("SELECT * FROM plans ORDER BY scans_per_month").all<PlanRow>();
  return results.map((row) => ({
    id: row.id,
    name: row.name,
    scansPerMonth: row.scans_per_month,
    ocrScansPerMonth: row.ocr_scans_per_month,
    pricePaise: row.price_paise,
  }));
}
