import type { Lead, LeadEvent } from "@leadlens/shared";
import { describe, expect, it } from "vitest";
import { computeLocalAnalytics } from "./analytics";
import { buildImportPlan, detectColumnMapping, hasMappedContactColumn } from "./bulk-import";
import { leadsForEvent } from "./csv";
import { EventStore } from "./events";
import { EMPTY_FIELDS } from "./lead-fields";
import { LeadStore } from "./lead-store";
import { memoryStorage } from "./memory-storage";

const savedLead = (overrides: Partial<Lead> = {}): Lead => ({
  id: "lead-1",
  name: "Priya Sharma",
  phone: "+91 98450 12345",
  email: "priya@zenith.in",
  company: "Zenith",
  website: "",
  notes: "Met at booth 2",
  status: "follow-up",
  eventId: null,
  createdAt: "2026-12-30T10:00:00.000Z",
  updatedAt: "2026-12-30T10:00:00.000Z",
  workspaceId: null,
  scannedBy: null,
  ...overrides,
});

describe("detectColumnMapping", () => {
  it("detects CRM headers and does not confuse Company Website with Company", () => {
    const mapping = detectColumnMapping(
      ["First Name", "Last Name", "Work Email", "Mobile No", "Company", "Company Website", "Notes", "Lead Status", "Random ID"],
      [["Priya", "Sharma", "priya@zenith.in", "+91 98450 12345", "Zenith", "zenith.in", "Hot lead", "Connected", "123"]],
    );
    expect(mapping).toEqual([
      "firstName",
      "lastName",
      "email",
      "phone",
      "company",
      "website",
      "notes",
      "status",
      "ignore",
    ]);
  });

  it("falls back to sample values when headers are vague", () => {
    const mapping = detectColumnMapping(
      ["Col A", "Col B", "Col C"],
      [
        ["priya@zenith.in", "+91 98450 12345", "https://zenith.in"],
        ["rahul@kora.in", "+91 99001 22334", "https://kora.in"],
      ],
    );
    expect(mapping).toEqual(["email", "phone", "website"]);
  });

  it("reports missing contact columns when everything is ignored or notes-only", () => {
    expect(hasMappedContactColumn(["ignore", "notes", "status"])).toBe(false);
    expect(hasMappedContactColumn(["ignore", "company"])).toBe(true);
  });
});

describe("buildImportPlan", () => {
  it("combines first/last name, flags invalid rows, and normalizes statuses", () => {
    const mapping = ["firstName", "lastName", "email", "phone", "website", "status"] as const;
    const plan = buildImportPlan(
      {
        rows: [
          ["Asha", "Nair", "asha@kora.in", "+91 99001 22334", "kora.in", "Connected"],
          ["", "", "", "", "", ""], // empty contact
          ["Bad", "Email", "not-an-email", "9845012345", "", ""],
          ["Short", "Phone", "ok@example.com", "123", "", ""],
          ["Bad", "Site", "site@example.com", "", "not a url", ""],
          ["Huge", "Name", "x@example.com", "", "", "MysteryStage"],
        ],
      },
      [...mapping],
      [],
      "skip",
      "ev-1",
    );

    expect(plan.counts).toMatchObject({
      total: 6,
      new: 2,
      invalid: 4,
      importable: 2,
    });
    expect(plan.rows[0]!.fields).toMatchObject({
      name: "Asha Nair",
      status: "connected",
      eventId: "ev-1",
    });
    expect(plan.rows[1]!.reasons).toContain("Missing contact details");
    expect(plan.rows[2]!.reasons).toContain("Invalid email address");
    expect(plan.rows[3]!.reasons).toContain("Phone number is too short");
    expect(plan.rows[4]!.reasons).toContain("Invalid website URL");
    expect(plan.rows[5]!.warnings[0]).toMatch(/MysteryStage/);
  });

  it("handles over-length fields exceeding API sync schema limits", () => {
    const plan = buildImportPlan(
      { rows: [["A".repeat(501), "a@b.com"]] },
      ["name", "email"],
      [],
      "skip",
    );
    expect(plan.rows[0]!.status).toBe("invalid");
    expect(plan.rows[0]!.reasons[0]).toMatch(/500 characters/);
  });

  it("skips existing and in-file duplicates when duplicateMode is skip", () => {
    const existing = [savedLead()];
    const plan = buildImportPlan(
      {
        rows: [
          ["Priya", "PRIYA@ZENITH.IN", "", ""], // existing by email
          ["Priya Duplicate Phone", "", "98450-12345", ""], // existing by phone
          ["Rahul", "rahul@kora.in", "+91 99001 11223", ""], // new
          ["Rahul Again", "rahul@kora.in", "", ""], // in-file dup
        ],
      },
      ["name", "email", "phone", "notes"],
      existing,
      "skip",
    );

    expect(plan.counts).toMatchObject({
      total: 4,
      new: 1,
      skip: 3,
      duplicates: 3,
      importable: 1,
    });
    expect(plan.rows[3]!.duplicateOfRow).toBe(4);
  });

  it("updates existing leads cumulatively when multiple file rows match the same lead", () => {
    const existing = [savedLead({ website: "", notes: "Initial note" })];
    const plan = buildImportPlan(
      {
        rows: [
          ["Priya Sharma", "priya@zenith.in", "", "zenith.in", "First CSV note"],
          ["Priya S.", "PRIYA@ZENITH.IN", "", "", "Second CSV note"],
        ],
      },
      ["name", "email", "phone", "website", "notes"],
      existing,
      "update",
      "ev-expo",
    );

    expect(plan.counts).toMatchObject({ update: 1, skip: 1, importable: 1 });
    const combined = plan.rows[0]!.combinedFields!;
    expect(combined.website).toBe("zenith.in");
    expect(combined.eventId).toBe("ev-expo");
    expect(combined.notes).toContain("Initial note");
    expect(combined.notes).toContain("First CSV note");
    expect(combined.notes).toContain("Second CSV note");
  });
});

describe("LeadStore.bulkImport & dashboard inclusion", () => {
  it("writes atomically and rolls back completely if storage throws", () => {
    const storage = memoryStorage();
    const store = new LeadStore(storage);
    store.add({ ...EMPTY_FIELDS, name: "Existing" });

    storage.setItem = () => {
      throw new Error("QuotaExceededError");
    };
    expect(() =>
      store.bulkImport({
        additions: [
          { ...EMPTY_FIELDS, name: "One" },
          { ...EMPTY_FIELDS, name: "Two" },
        ],
        updates: [],
      }),
    ).toThrow(/QuotaExceededError/);
    expect(store.list().map((lead) => lead.name)).toEqual(["Existing"]);
  });

  it("associates imported leads with a created event and includes them in analytics", () => {
    const storage = memoryStorage();
    const events = new EventStore(storage);
    const leads = new LeadStore(storage);

    const createdEvent: LeadEvent = events.add({
      name: "India Textile Expo",
      date: "2027-01-01",
      location: "Surat",
    });

    const existing = leads.add({ ...EMPTY_FIELDS, name: "Priya", email: "priya@zenith.in", phone: "" });
    const { created, updated } = leads.bulkImport({
      additions: [
        { ...EMPTY_FIELDS, name: "Rahul", email: "rahul@kora.in", phone: "+91 99001 22334", eventId: createdEvent.id },
      ],
      updates: [
        { id: existing.id, fields: { company: "Zenith", phone: "+91 98450 12345", eventId: createdEvent.id } },
      ],
    });

    expect(created).toHaveLength(1);
    expect(updated).toHaveLength(1);
    expect(leadsForEvent(leads.list(), events.list(), createdEvent.id)).toHaveLength(2);

    const stats = computeLocalAnalytics(leads.list(), events.list(), [], new Date("2027-01-01T12:00:00Z"));
    expect(stats.totalLeads).toBe(2);
    expect(stats.withBoth).toBe(2);
    expect(stats.byEvent).toMatchObject([{ eventId: createdEvent.id, eventName: "India Textile Expo", count: 2 }]);
  });
});
