import type { Lead, LeadEvent } from "@leadlens/shared";
import { describe, expect, it } from "vitest";
import { computeLocalAnalytics } from "./analytics";
import { formatPaise } from "./razorpay-checkout";

function makeLead(overrides: Partial<Lead>): Lead {
  return {
    id: "0".repeat(32),
    name: "Asha",
    phone: "",
    email: "",
    company: "",
    website: "",
    notes: "",
    status: "follow-up",
    eventId: null,
    createdAt: "2026-12-30T10:00:00.000Z",
    updatedAt: "2026-12-30T10:00:00.000Z",
    workspaceId: null,
    scannedBy: null,
    ...overrides,
  };
}

describe("local analytics and checkout formatting", () => {
  it("computes counts, 14-day series, and event grouping accurately", () => {
    const now = new Date("2026-12-31T12:00:00.000Z");
    const events: LeadEvent[] = [
      { id: "e1", name: "Expo", date: "2026-12-30", location: "", createdAt: "2026-12-30T00:00:00.000Z", updatedAt: "2026-12-30T00:00:00.000Z" },
    ];
    const leads = [
      makeLead({ id: "1", phone: "+91 12345", email: "a@b.com", status: "connected", eventId: "e1", createdAt: "2026-12-31T09:00:00.000Z" }),
      makeLead({ id: "2", company: "OnlyCo", status: "follow-up", createdAt: "2026-12-20T09:00:00.000Z" }),
      makeLead({ id: "3", email: "c@d.com", status: "contacted", eventId: "missing", createdAt: "2026-10-01T09:00:00.000Z" }),
    ];

    const summary = computeLocalAnalytics(leads, events, [], now);
    expect(summary.totalLeads).toBe(3);
    expect(summary.leadsLast7Days).toBe(1);
    expect(summary.leadsLast30Days).toBe(2);
    expect(summary.withPhone).toBe(1);
    expect(summary.withEmail).toBe(2);
    expect(summary.withBoth).toBe(1);
    expect(summary.missingContact).toBe(1);
    expect(summary.scansPerDay).toHaveLength(14);
    expect(summary.scansPerDay.at(-1)?.count).toBe(1);
    expect(summary.byEvent).toMatchObject([
      { eventId: null, eventName: "No event", count: 2 },
      { eventId: "e1", eventName: "Expo", count: 1 },
    ]);
  });

  it("formats INR paise safely and returns TBD for null", () => {
    expect(formatPaise(null)).toBe("Pricing TBD");
    expect(formatPaise(49900)).toContain("499");
  });
});
