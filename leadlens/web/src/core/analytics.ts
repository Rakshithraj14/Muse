import type { AnalyticsEventRow, AnalyticsSummary, Lead, LeadEvent, LeadStatus, Reminder } from "@leadlens/shared";
import { buildReminderLists, todayDay } from "./reminders";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Computes analytics directly from local device leads, events, and reminders (works offline / free tier). */
export function computeLocalAnalytics(
  leads: readonly Lead[],
  events: readonly LeadEvent[],
  reminders: readonly Reminder[] = [],
  now: Date = new Date(),
): AnalyticsSummary {
  const since7 = now.getTime() - 7 * DAY_MS;
  const since30 = now.getTime() - 30 * DAY_MS;
  const eventMap = new Map(events.map((e) => [e.id, e]));

  const byStatus: Record<LeadStatus, number> = {
    "follow-up": 0,
    contacted: 0,
    connected: 0,
  };
  const byRating = {
    hot: 0,
    warm: 0,
    cold: 0,
    unrated: 0,
  };
  let opportunities = 0;
  let openFollowUps = 0;
  let leadsLast7Days = 0;
  let leadsLast30Days = 0;
  let withPhone = 0;
  let withEmail = 0;
  let withBoth = 0;
  let missingContact = 0;

  const dayCounts = new Map<string, number>();
  const eventBuckets = new Map<
    string | null,
    {
      count: number;
      hotCount: number;
      warmCount: number;
      coldCount: number;
      followUpCount: number;
      connectedCount: number;
    }
  >();

  for (const lead of leads) {
    byStatus[lead.status] = (byStatus[lead.status] ?? 0) + 1;

    if (!lead.archivedAt) {
      if (lead.scoreRating === "hot") byRating.hot++;
      else if (lead.scoreRating === "warm") byRating.warm++;
      else if (lead.scoreRating === "cold") byRating.cold++;
      else byRating.unrated++;

      if (lead.status === "follow-up") openFollowUps++;
      if (lead.status === "follow-up" || lead.scoreRating === "hot" || lead.scoreRating === "warm") {
        opportunities++;
      }
    }

    const ts = Date.parse(lead.createdAt);
    if (!Number.isNaN(ts)) {
      if (ts >= since7) leadsLast7Days++;
      if (ts >= since30) leadsLast30Days++;
      const dayKey = new Date(ts).toISOString().slice(0, 10);
      dayCounts.set(dayKey, (dayCounts.get(dayKey) ?? 0) + 1);
    }

    const hasPhone = lead.phone.trim().length > 0;
    const hasEmail = lead.email.trim().length > 0;
    if (hasPhone) withPhone++;
    if (hasEmail) withEmail++;
    if (hasPhone && hasEmail) withBoth++;
    if (!hasPhone && !hasEmail) missingContact++;

    const key = lead.eventId && eventMap.has(lead.eventId) ? lead.eventId : null;
    const bucket = eventBuckets.get(key) ?? {
      count: 0,
      hotCount: 0,
      warmCount: 0,
      coldCount: 0,
      followUpCount: 0,
      connectedCount: 0,
    };
    bucket.count++;
    if (lead.scoreRating === "hot") bucket.hotCount++;
    else if (lead.scoreRating === "warm") bucket.warmCount++;
    else if (lead.scoreRating === "cold") bucket.coldCount++;
    if (lead.status === "follow-up") bucket.followUpCount++;
    if (lead.status === "connected") bucket.connectedCount++;
    eventBuckets.set(key, bucket);
  }

  const scansPerDay: Array<{ date: string; count: number }> = [];
  for (let i = 13; i >= 0; i--) {
    const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i))
      .toISOString()
      .slice(0, 10);
    scansPerDay.push({ date: day, count: dayCounts.get(day) ?? 0 });
  }

  const byEvent: AnalyticsEventRow[] = [...eventBuckets.entries()]
    .map(([eventId, stats]) => {
      const event = eventId ? eventMap.get(eventId) : undefined;
      return {
        eventId,
        eventName: event ? event.name : "No event",
        count: stats.count,
        hotCount: stats.hotCount,
        warmCount: stats.warmCount,
        coldCount: stats.coldCount,
        followUpCount: stats.followUpCount,
        connectedCount: stats.connectedCount,
        date: event?.date ?? null,
        location: event?.location ?? "",
      };
    })
    .sort((a, b) => b.count - a.count || a.eventName.localeCompare(b.eventName));

  const reminderLists = buildReminderLists(reminders, leads, todayDay(now));

  return {
    totalLeads: leads.length,
    leadsLast7Days,
    leadsLast30Days,
    byStatus,
    byRating,
    opportunities,
    openFollowUps,
    remindersDue: {
      overdue: reminderLists.counts.overdue,
      today: reminderLists.counts.today,
      upcoming: reminderLists.counts.upcoming,
      completed: reminderLists.counts.completed,
    },
    withPhone,
    withEmail,
    withBoth,
    missingContact,
    scansPerDay,
    byEvent,
    aiScansThisMonth: 0,
    sequencesActive: 0,
    sequencesReplied: 0,
    responseRate: 0,
  };
}
