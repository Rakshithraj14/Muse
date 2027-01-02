import type { AnalyticsEventRow, AnalyticsSummary, LeadScore, LeadStatus } from "@leadlens/shared";
import { signedIn } from "../auth/session";
import { json } from "../http";
import type { Route } from "../router";

const DAY_MS = 24 * 60 * 60 * 1000;

export const analyticsRoutes: Route[] = [
  {
    method: "GET",
    path: "/analytics",
    handler: signedIn(async ({ env }, user) => {
      return json({ analytics: await computeAnalytics(env.DB, user.id) });
    }),
  },
];

export async function computeAnalytics(
  db: D1Database,
  userId: string,
  now: Date = new Date(),
): Promise<AnalyticsSummary> {
  const since7 = new Date(now.getTime() - 7 * DAY_MS).toISOString();
  const since14 = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 13)).toISOString();
  const since30 = new Date(now.getTime() - 30 * DAY_MS).toISOString();
  const monthPrefix = now.toISOString().slice(0, 7);
  const today = now.toISOString().slice(0, 10);

  const [totals, statusRows, ratingRow, dayRows, eventRows, scanRow, seqRow, reminderRow, leadFollowUpRow] =
    await Promise.all([
      db
        .prepare(
          `SELECT
             COUNT(*) AS total,
             SUM(CASE WHEN created_at >= ?2 THEN 1 ELSE 0 END) AS last7,
             SUM(CASE WHEN created_at >= ?3 THEN 1 ELSE 0 END) AS last30,
             SUM(CASE WHEN phone != '' THEN 1 ELSE 0 END) AS with_phone,
             SUM(CASE WHEN email != '' THEN 1 ELSE 0 END) AS with_email,
             SUM(CASE WHEN phone != '' AND email != '' THEN 1 ELSE 0 END) AS with_both,
             SUM(CASE WHEN phone = '' AND email = '' THEN 1 ELSE 0 END) AS missing_contact
           FROM leads
           WHERE user_id = ?1 AND deleted_at IS NULL`,
        )
        .bind(userId, since7, since30)
        .first<{
          total: number;
          last7: number | null;
          last30: number | null;
          with_phone: number | null;
          with_email: number | null;
          with_both: number | null;
          missing_contact: number | null;
        }>(),
      db
        .prepare(
          `SELECT status, COUNT(*) AS count
           FROM leads
           WHERE user_id = ?1 AND deleted_at IS NULL
           GROUP BY status`,
        )
        .bind(userId)
        .all<{ status: LeadStatus; count: number }>(),
      db
        .prepare(
          `SELECT
             SUM(CASE WHEN score_rating = 'hot' THEN 1 ELSE 0 END) AS hot,
             SUM(CASE WHEN score_rating = 'warm' THEN 1 ELSE 0 END) AS warm,
             SUM(CASE WHEN score_rating = 'cold' THEN 1 ELSE 0 END) AS cold,
             SUM(CASE WHEN score_rating IS NULL THEN 1 ELSE 0 END) AS unrated,
             SUM(CASE WHEN status = 'follow-up' OR score_rating IN ('hot', 'warm') THEN 1 ELSE 0 END) AS opportunities,
             SUM(CASE WHEN status = 'follow-up' THEN 1 ELSE 0 END) AS follow_ups
           FROM leads
           WHERE user_id = ?1 AND deleted_at IS NULL AND archived_at IS NULL`,
        )
        .bind(userId)
        .first<{
          hot: number | null;
          warm: number | null;
          cold: number | null;
          unrated: number | null;
          opportunities: number | null;
          follow_ups: number | null;
        }>(),
      db
        .prepare(
          `SELECT substr(created_at, 1, 10) AS date, COUNT(*) AS count
           FROM leads
           WHERE user_id = ?1 AND deleted_at IS NULL AND created_at >= ?2
           GROUP BY substr(created_at, 1, 10)`,
        )
        .bind(userId, since14)
        .all<{ date: string; count: number }>(),
      db
        .prepare(
          `SELECT
             CASE WHEN e.id IS NOT NULL THEN l.event_id ELSE NULL END AS eventId,
             COALESCE(e.name, 'No event') AS eventName,
             e.date AS date,
             COALESCE(e.location, '') AS location,
             COUNT(*) AS count,
             SUM(CASE WHEN l.score_rating = 'hot' THEN 1 ELSE 0 END) AS hotCount,
             SUM(CASE WHEN l.score_rating = 'warm' THEN 1 ELSE 0 END) AS warmCount,
             SUM(CASE WHEN l.score_rating = 'cold' THEN 1 ELSE 0 END) AS coldCount,
             SUM(CASE WHEN l.status = 'follow-up' THEN 1 ELSE 0 END) AS followUpCount,
             SUM(CASE WHEN l.status = 'connected' THEN 1 ELSE 0 END) AS connectedCount
           FROM leads l
           LEFT JOIN events e ON e.user_id = l.user_id AND e.id = l.event_id AND e.deleted_at IS NULL
           WHERE l.user_id = ?1 AND l.deleted_at IS NULL
           GROUP BY CASE WHEN e.id IS NOT NULL THEN l.event_id ELSE NULL END, e.name, e.date, e.location
           ORDER BY count DESC`,
        )
        .bind(userId)
        .all<AnalyticsEventRow>(),
      db
        .prepare(
          `SELECT COUNT(*) AS count FROM scans
           WHERE user_id = ?1 AND period = ?2
             AND (status = 'done' OR (status = 'failed' AND result IS NOT NULL))`,
        )
        .bind(userId, monthPrefix)
        .first<{ count: number }>(),
      db
        .prepare(
          `SELECT
             COUNT(*) AS total,
             SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS active,
             SUM(CASE WHEN status = 'replied' THEN 1 ELSE 0 END) AS replied
           FROM followup_sequences
           WHERE user_id = ?1`,
        )
        .bind(userId)
        .first<{ total: number; active: number | null; replied: number | null }>(),
      db
        .prepare(
          `SELECT
             SUM(CASE WHEN completed_at IS NULL AND due_date < ?2 THEN 1 ELSE 0 END) AS overdue,
             SUM(CASE WHEN completed_at IS NULL AND due_date = ?2 THEN 1 ELSE 0 END) AS due_today,
             SUM(CASE WHEN completed_at IS NULL AND due_date > ?2 THEN 1 ELSE 0 END) AS upcoming,
             SUM(CASE WHEN completed_at IS NOT NULL THEN 1 ELSE 0 END) AS completed
           FROM reminders
           WHERE user_id = ?1 AND deleted_at IS NULL`,
        )
        .bind(userId, today)
        .first<{
          overdue: number | null;
          due_today: number | null;
          upcoming: number | null;
          completed: number | null;
        }>(),
      db
        .prepare(
          `SELECT
             SUM(CASE WHEN follow_up_date < ?2 THEN 1 ELSE 0 END) AS overdue,
             SUM(CASE WHEN follow_up_date = ?2 THEN 1 ELSE 0 END) AS due_today,
             SUM(CASE WHEN follow_up_date > ?2 THEN 1 ELSE 0 END) AS upcoming
           FROM leads
           WHERE user_id = ?1 AND deleted_at IS NULL AND follow_up_date IS NOT NULL AND follow_up_date != ''`,
        )
        .bind(userId, today)
        .first<{
          overdue: number | null;
          due_today: number | null;
          upcoming: number | null;
        }>(),
    ]);

  const byStatus: Record<LeadStatus, number> = {
    "follow-up": 0,
    contacted: 0,
    connected: 0,
  };
  for (const row of statusRows.results) {
    if (row.status in byStatus) byStatus[row.status] = row.count;
  }

  const byRating: Record<LeadScore["rating"] | "unrated", number> = {
    hot: ratingRow?.hot ?? 0,
    warm: ratingRow?.warm ?? 0,
    cold: ratingRow?.cold ?? 0,
    unrated: ratingRow?.unrated ?? 0,
  };

  const dayMap = new Map(dayRows.results.map((r) => [r.date, r.count]));
  const scansPerDay: Array<{ date: string; count: number }> = [];
  for (let i = 13; i >= 0; i--) {
    const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i))
      .toISOString()
      .slice(0, 10);
    scansPerDay.push({ date: day, count: dayMap.get(day) ?? 0 });
  }

  const seqTotal = seqRow?.total ?? 0;
  const seqReplied = seqRow?.replied ?? 0;

  return {
    totalLeads: totals?.total ?? 0,
    leadsLast7Days: totals?.last7 ?? 0,
    leadsLast30Days: totals?.last30 ?? 0,
    byStatus,
    byRating,
    opportunities: ratingRow?.opportunities ?? 0,
    openFollowUps: ratingRow?.follow_ups ?? 0,
    remindersDue: {
      overdue: (reminderRow?.overdue ?? 0) + (leadFollowUpRow?.overdue ?? 0),
      today: (reminderRow?.due_today ?? 0) + (leadFollowUpRow?.due_today ?? 0),
      upcoming: (reminderRow?.upcoming ?? 0) + (leadFollowUpRow?.upcoming ?? 0),
      completed: reminderRow?.completed ?? 0,
    },
    withPhone: totals?.with_phone ?? 0,
    withEmail: totals?.with_email ?? 0,
    withBoth: totals?.with_both ?? 0,
    missingContact: totals?.missing_contact ?? 0,
    scansPerDay,
    byEvent: eventRows.results.map((row) => ({
      eventId: row.eventId ?? null,
      eventName: row.eventName,
      count: row.count,
      hotCount: row.hotCount ?? 0,
      warmCount: row.warmCount ?? 0,
      coldCount: row.coldCount ?? 0,
      followUpCount: row.followUpCount ?? 0,
      connectedCount: row.connectedCount ?? 0,
      date: row.date ?? null,
      location: row.location ?? "",
    })),
    aiScansThisMonth: scanRow?.count ?? 0,
    sequencesActive: seqRow?.active ?? 0,
    sequencesReplied: seqReplied,
    responseRate: seqTotal > 0 ? Math.round((seqReplied / seqTotal) * 100) : 0,
  };
}
