import type { Lead } from "@leadlens/shared";
import { describe, expect, it } from "vitest";
import { combineLead, findDuplicates } from "./duplicates";
import { EMPTY_FIELDS } from "./lead-fields";

const meera: Lead = {
  ...EMPTY_FIELDS,
  id: "1",
  name: "Meera Nair",
  phone: "+91 98450 12345",
  email: "meera@northline.example",
  createdAt: "2026-12-31T00:00:00.000Z",
  updatedAt: "2026-12-31T00:00:00.000Z",
  workspaceId: null,
  scannedBy: null,
};
const sam: Lead = { ...meera, id: "2", name: "Sam", phone: "", email: "sam@harbour.example" };
const leads = [meera, sam];

describe("findDuplicates", () => {
  it("matches the phone however it is written, and the email in any case", () => {
    expect(findDuplicates(leads, { phone: "098450 12345", email: "" })).toEqual([
      { lead: meera, matches: ["phone"] },
    ]);
    expect(findDuplicates(leads, { phone: "", email: " Meera@Northline.example " })).toEqual([
      { lead: meera, matches: ["email"] },
    ]);
  });

  it("finds every lead that matches", () => {
    const found = findDuplicates(leads, { phone: meera.phone, email: sam.email });
    expect(found.map(({ lead }) => lead.id)).toEqual(["1", "2"]);
  });

  it("does not match blanks", () => {
    expect(findDuplicates([sam], { phone: "", email: "" })).toEqual([]);
  });

  it("only looks at what changed while editing", () => {
    const twin = { ...meera, id: "3" };
    const all = [meera, twin];
    expect(findDuplicates(all, { ...twin, phone: "9845012345" }, twin)).toEqual([]);
    expect(findDuplicates(leads, { ...sam, phone: meera.phone }, sam)).toEqual([
      { lead: meera, matches: ["phone"] },
    ]);
  });
});

describe("combineLead", () => {
  it("adds and replaces details but never blanks them", () => {
    const next = combineLead(meera, { ...EMPTY_FIELDS, name: "Meera N.", website: "northline.example" });
    expect(next).toMatchObject({
      name: "Meera N.",
      phone: meera.phone,
      email: meera.email,
      website: "northline.example",
    });
  });

  it("keeps the saved spelling of the same number", () => {
    expect(combineLead(meera, { ...EMPTY_FIELDS, phone: "9845012345" }).phone).toBe(meera.phone);
  });

  it("keeps both notes once", () => {
    const saved = { ...meera, notes: "Stall 12" };
    expect(combineLead(saved, { ...EMPTY_FIELDS, notes: "Send pricing" }).notes).toBe(
      "Stall 12\nSend pricing",
    );
    expect(combineLead(saved, { ...EMPTY_FIELDS, notes: "Stall 12" }).notes).toBe("Stall 12");
  });

  it("keeps a new note that is only part of a saved line", () => {
    const saved = { ...meera, notes: "Send pricing by Friday\nStall 12\nLikes linen" };
    const notesAfter = (notes: string) => combineLead(saved, { ...EMPTY_FIELDS, notes }).notes;
    expect(notesAfter("Send pricing")).toBe(`${saved.notes}\nSend pricing`);
    expect(notesAfter("Stall 1")).toBe(`${saved.notes}\nStall 1`);
    expect(notesAfter("Stall 12\nLikes linen")).toBe(saved.notes);
  });

  it("does not undo the status or event with defaults", () => {
    const saved: Lead = { ...meera, status: "connected", eventId: "expo" };
    expect(combineLead(saved, EMPTY_FIELDS)).toMatchObject({ status: "connected", eventId: "expo" });
    expect(combineLead(saved, { ...EMPTY_FIELDS, status: "contacted", eventId: "fair" })).toMatchObject({
      status: "contacted",
      eventId: "fair",
    });
  });
});
