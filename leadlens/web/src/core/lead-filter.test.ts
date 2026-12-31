import type { Lead } from "@leadlens/shared";
import { describe, expect, it } from "vitest";
import { filterLeads, missingContact } from "./lead-filter";

function lead(fields: Partial<Lead>): Lead {
  return {
    id: "1",
    name: "",
    phone: "",
    email: "",
    company: "",
    website: "",
    notes: "",
    status: "follow-up",
    eventId: null,
    createdAt: "2026-12-31T00:00:00.000Z",
    updatedAt: "2026-12-31T00:00:00.000Z",
    workspaceId: null,
    scannedBy: null,
    ...fields,
  };
}

const meera = lead({ name: "Meera Nair", company: "Northline Textiles", phone: "+91 98450 12345" });
const sam = lead({ name: "Sam Okoro", email: "sam@harbour.example", notes: "Met at stall 12" });
const leads = [meera, sam];

describe("filterLeads", () => {
  it("returns everything for an empty search", () => {
    expect(filterLeads(leads, "  ", "all")).toEqual(leads);
  });

  it("matches words in any field, in any order and case", () => {
    expect(filterLeads(leads, "textiles MEERA", "all")).toEqual([meera]);
    expect(filterLeads(leads, "harbour stall", "all")).toEqual([sam]);
    expect(filterLeads(leads, "meera harbour", "all")).toEqual([]);
  });

  it("ignores spacing and punctuation in phone numbers", () => {
    expect(filterLeads(leads, "98450-123", "all")).toEqual([meera]);
  });

  it("still finds numbers outside the phone field", () => {
    expect(filterLeads(leads, "12", "all")).toEqual(leads);
  });

  it("combines the filter with the search", () => {
    expect(filterLeads(leads, "", "phone")).toEqual([meera]);
    expect(filterLeads(leads, "", "email")).toEqual([sam]);
    expect(filterLeads(leads, "meera", "email")).toEqual([]);
  });

  it("filters by follow-up status", () => {
    const connected = lead({ name: "Asha Rao", status: "connected" });
    expect(filterLeads([...leads, connected], "", "follow-up")).toEqual(leads);
    expect(filterLeads([...leads, connected], "", "connected")).toEqual([connected]);
    expect(filterLeads(leads, "", "contacted")).toEqual([]);
  });
});

describe("missingContact", () => {
  it("names each missing way to reach the lead", () => {
    expect(missingContact(meera)).toEqual(["No email"]);
    expect(missingContact(sam)).toEqual(["No phone"]);
    expect(missingContact(lead({}))).toEqual(["No phone", "No email"]);
    expect(missingContact(lead({ phone: "1", email: "a@b.c" }))).toEqual([]);
  });
});
