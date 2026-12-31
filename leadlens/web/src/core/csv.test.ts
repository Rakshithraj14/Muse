import type { Lead } from "@leadlens/shared";
import { describe, expect, it } from "vitest";
import { leadsToCsv } from "./csv";

const HEADER = "Name,Phone,Email,Company,Website,Notes,Created\r\n";

const lead: Lead = {
  id: "1",
  name: "Priya Sharma",
  phone: "+91 98450 12345",
  email: "priya@zenith.in",
  company: "Zenith",
  website: "zenith.in",
  notes: "",
  createdAt: "2026-12-31T09:00:00.000Z",
  updatedAt: "2026-12-31T09:00:00.000Z",
  workspaceId: null,
  scannedBy: null,
};

describe("leadsToCsv", () => {
  it("writes only the header when there are no leads", () => {
    expect(leadsToCsv([])).toBe(HEADER);
  });

  it("writes one row per lead and leaves phone numbers unchanged", () => {
    expect(leadsToCsv([lead])).toBe(
      `${HEADER}Priya Sharma,+91 98450 12345,priya@zenith.in,Zenith,zenith.in,,2026-12-31T09:00:00.000Z\r\n`,
    );
  });

  it("quotes commas, quotes and line breaks", () => {
    const csv = leadsToCsv([{ ...lead, company: 'Smith, "Jones" & Co', notes: "one\ntwo" }]);
    expect(csv).toContain('"Smith, ""Jones"" & Co"');
    expect(csv).toContain('"one\ntwo"');
  });

  it("neutralises spreadsheet formulas", () => {
    const csv = leadsToCsv([{ ...lead, name: "=1+1", company: "@SUM(A1)", notes: "+cmd|x" }]);
    expect(csv).toContain("'=1+1,");
    expect(csv).toContain("'@SUM(A1)");
    expect(csv).toContain("'+cmd|x");
  });
});
