import type { AnalyticsSummary, Lead, LeadEvent, LeadStatus } from "@leadlens/shared";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Computes analytics directly from local device leads and events (works offline / free tier). */
export function computeLocalAnalytics(
  leads: readonly Lead[],
  events: readonly LeadEvent[],
  now: Date = new Date(),
): AnalyticsSummary {
  const since7 = now.getTime() - 7 * DAY_MS;
  const since30 = now.getTime() - 30 * DAY_MS;
  const eventNames = new Map(events.map((e) => [e.id, e.name]));

  const byStatus: Record<LeadStatus, number> = {
    "follow-up": 0,
    contacted: 0,
    connected: 0,
  };
  let leadsLast7Days = 0;
  let leadsLast30Days = 0;
  let withPhone = 0;
  let withEmail = 0;
  let withBoth = 0;
  let missingContact = 0;

  const dayCounts = new Map<string, number>();
  const eventCounts = new Map<string | null, number>();

  for (const lead of leads) {
    byStatus[lead.status] = (byStatus[lead.status] ?? 0) + 1;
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
    const key = lead.eventId && eventNames.has(lead.eventId) ? lead.eventId : null;
    eventCounts.set(key, (eventCounts.get(key) ?? 0) + 1);
  }

  const scansPerDay: Array<{ date: string; count: number }> = [];
  for (let i = 13; i >= 0; i--) {
    const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i))
      .toISOString()
      .slice(0, 10);
    scansPerDay.push({ date: day, count: dayCounts.get(day) ?? 0 });
  }

  const byEvent = [...eventCounts.entries()]
    .map(([eventId, count]) => ({
      eventId,
      eventName: eventId ? (eventNames.get(eventId) ?? "Unknown event") : "No event",
      count,
    }))
    .sort((a, b) => b.count - a.count);

  return {
    totalLeads: leads.length,
    leadsLast7Days,
    leadsLast30Days,
    byStatus,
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
