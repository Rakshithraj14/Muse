import type { Lead, LeadEvent } from "@leadlens/shared";
import { describe, expect, it } from "vitest";
import { leadsToCsv } from "./csv";

const events: LeadEvent[] = [
  { id: "e1", name: "Textile Expo, Surat", date: "2026-12-31", location: "", createdAt: "", updatedAt: "" },
];

const HEADER = "Name,Phone,Email,Company,Website,Notes,Status,Event,Created\r\n";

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
      `${HEADER}Priya Sharma,+91 98450 12345,priya@zenith.in,Zenith,zenith.in,,Followed up,"Textile Expo, Surat",2026-12-31T09:00:00.000Z\r\n`,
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
  });

  it.each(["+1-415-555-0132", "+1 (415) 555-0132", "+919845012345", "-1+2", "+1 415-555"])(
    "keeps %s from being calculated",
    (phone) => {
      expect(leadsToCsv([{ ...lead, phone }], events)).toContain(`Priya Sharma,'${phone},`);
    },
  );
});
