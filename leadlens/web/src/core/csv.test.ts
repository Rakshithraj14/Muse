import type { Lead, LeadEvent } from "@leadlens/shared";
import { describe, expect, it } from "vitest";
import { eventCsvFileName, eventSlug, leadsForEvent, leadsToCsv, teamLeadsToCsv } from "./csv";

const events: LeadEvent[] = [
  { id: "e1", name: "Textile Expo, Surat", date: "2026-12-31", location: "", createdAt: "", updatedAt: "" },
];

const HEADER = "Name,Phone,Email,Company,Website,Notes,Status,Event,Created,Voice notes\r\n";

const lead: Lead = {
  id: "1",
  name: "Priya Sharma",
  phone: "+91 98450 12345",
  email: "priya@zenith.in",
  company: "Zenith",
  website: "zenith.in",
  notes: "",
  status: "contacted",
  eventId: "e1",
  createdAt: "2026-12-31T09:00:00.000Z",
  updatedAt: "2026-12-31T09:00:00.000Z",
  workspaceId: null,
  scannedBy: null,
};

describe("leadsToCsv", () => {
  it("writes only the header when there are no leads", () => {
    expect(leadsToCsv([], events)).toBe(HEADER);
  });

  it("writes one row per lead and leaves phone numbers unchanged", () => {
    expect(leadsToCsv([lead], events)).toBe(
      `${HEADER}Priya Sharma,+91 98450 12345,priya@zenith.in,Zenith,zenith.in,,Followed up,"Textile Expo, Surat",2026-12-31T09:00:00.000Z,\r\n`,
    );
  });

  it("leaves the event blank when it no longer exists", () => {
    expect(leadsToCsv([lead], [])).toContain(",Followed up,,2026");
  });

  it("quotes commas, quotes and line breaks", () => {
    const csv = leadsToCsv([{ ...lead, company: 'Smith, "Jones" & Co', notes: "one\ntwo" }], events);
    expect(csv).toContain('"Smith, ""Jones"" & Co"');
    expect(csv).toContain('"one\ntwo"');
  });

  it("neutralises spreadsheet formulas", () => {
    const csv = leadsToCsv([{ ...lead, name: "=1+1", company: "@SUM(A1)", notes: "+cmd|x" }], events);
    expect(csv).toContain("'=1+1,");
    expect(csv).toContain("'@SUM(A1)");
    expect(csv).toContain("'+cmd|x");

    const ws = leadsToCsv([{ ...lead, name: " =1+1", notes: "\n=2+2" }], events);
    expect(ws).toContain("' =1+1,");
    expect(ws).toContain("\"'\n=2+2\"");
  });

  it.each(["+1-415-555-0132", "+1 (415) 555-0132", "+919845012345", "-1+2", "+1 415-555"])(
    "keeps %s from being calculated",
    (phone) => {
      expect(leadsToCsv([{ ...lead, phone }], events)).toContain(`Priya Sharma,'${phone},`);
    },
  );
});

describe("leadsForEvent", () => {
  const twoEvents: LeadEvent[] = [
    { id: "e1", name: "Textile Expo", date: "2026-12-31", location: "", createdAt: "", updatedAt: "" },
    { id: "e2", name: "Design Summit", date: "2026-12-30", location: "", createdAt: "", updatedAt: "" },
  ];
  const mixedLeads: Lead[] = [
    { ...lead, id: "l1", name: "One", eventId: "e1" },
    { ...lead, id: "l2", name: "Two", eventId: "e2" },
    { ...lead, id: "l3", name: "Three", eventId: null },
    { ...lead, id: "l4", name: "Four", eventId: "deleted-event" },
    { ...lead, id: "l5", name: "=Formula", eventId: "e1" },
  ];

  it("exports only leads matching the selected event", () => {
    const matched = leadsForEvent(mixedLeads, twoEvents, "e1");
    expect(matched.map((item) => item.id)).toEqual(["l1", "l5"]);
    const csv = leadsToCsv(matched, twoEvents);
    expect(csv).toContain("One,");
    expect(csv).toContain("'=Formula,");
    expect(csv).not.toContain("Two,");
    expect(csv).not.toContain("Three,");
    expect(csv).not.toContain("Four,");
  });

  it("groups null and orphaned event leads under the no-event group", () => {
    const matched = leadsForEvent(mixedLeads, twoEvents, null);
    expect(matched.map((item) => item.id)).toEqual(["l3", "l4"]);
    const csv = leadsToCsv(matched, twoEvents);
    expect(csv).toContain("Three,");
    expect(csv).toContain("Four,");
    expect(csv).not.toContain("One,");
    expect(csv).not.toContain("Two,");
  });

  it("excludes leads for an unknown eventId and returns empty when the requested event is unknown", () => {
    expect(leadsForEvent(mixedLeads, twoEvents, "e2").map((item) => item.id)).toEqual(["l2"]);
    expect(leadsForEvent(mixedLeads, twoEvents, "deleted-event")).toEqual([]);
    expect(leadsForEvent(mixedLeads, twoEvents, "never-existed")).toEqual([]);
  });

  it("returns empty when no leads match an existing event", () => {
    const extraEvent: LeadEvent = {
      id: "e3",
      name: "Empty Expo",
      date: "2026-12-29",
      location: "",
      createdAt: "",
      updatedAt: "",
    };
    expect(leadsForEvent(mixedLeads, [...twoEvents, extraEvent], "e3")).toEqual([]);
    expect(leadsForEvent([], twoEvents, "e1")).toEqual([]);
  });
});

describe("eventSlug and eventCsvFileName", () => {
  it("lowercases and collapses spaces and punctuation", () => {
    expect(eventSlug("Textile Expo, Surat 2026")).toBe("textile-expo-surat-2026");
    expect(eventSlug("  Summer   Fair -- Hall A  ")).toBe("summer-fair-hall-a");
    expect(eventCsvFileName("e1", "Textile Expo, Surat")).toBe("leadlens-textile-expo-surat.csv");
  });

  it("strips path separators and traversal characters", () => {
    expect(eventSlug("../../etc/passwd")).toBe("etc-passwd");
    expect(eventSlug("A/B\\C:D*E")).toBe("a-b-c-d-e");
    expect(eventCsvFileName("e1", "foo/bar\\baz")).toBe("leadlens-foo-bar-baz.csv");
  });

  it("normalizes accented latin names and falls back for empty or unicode-only names", () => {
    expect(eventSlug("Café & Expo")).toBe("cafe-expo");
    expect(eventSlug("日本語イベント")).toBe("event");
    expect(eventSlug("🎉🚀")).toBe("event");
    expect(eventSlug("")).toBe("event");
    expect(eventSlug("   ///   ")).toBe("event");
    expect(eventCsvFileName("e1", "日本語")).toBe("leadlens-event.csv");
    expect(eventCsvFileName("e1", "")).toBe("leadlens-event.csv");
  });

  it("caps long names without leaving a trailing dash", () => {
    const longSlug = eventSlug("a".repeat(120));
    expect(longSlug).toHaveLength(60);
    expect(longSlug).toBe("a".repeat(60));

    const hyphenated = eventSlug("word-".repeat(20));
    expect(hyphenated.length).toBeLessThanOrEqual(60);
    expect(hyphenated.endsWith("-")).toBe(false);
  });

  it("uses leadlens-no-event.csv for the null event group", () => {
    expect(eventCsvFileName(null, "No event")).toBe("leadlens-no-event.csv");
    expect(eventCsvFileName(null, "")).toBe("leadlens-no-event.csv");
  });
});

describe("teamLeadsToCsv", () => {
  it("names the event and who scanned the lead, and stops formulas in both", () => {
    const shared = {
      ...lead, workspaceId: "w1", scannedBy: "u1", scannedByName: "=cmd()", eventName: null, mergedFrom: [], version: 1, deletedAt: null, photoKey: null,
    };
    const csv = teamLeadsToCsv([shared, { ...shared, eventName: "Expo, Surat", scannedByName: "Ravi" }]);
    const [header, first, second] = csv.split("\r\n");
    expect(header).toBe("Name,Phone,Email,Company,Website,Notes,Status,Event,Scanned by,Created");
    expect(first).toContain(",Followed up,,'=cmd(),2026-12-31");
    expect(second).toContain(',"Expo, Surat",Ravi,2026-12-31');
  });
});
