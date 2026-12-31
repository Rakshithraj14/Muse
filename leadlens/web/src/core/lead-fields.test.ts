import type { Lead } from "@leadlens/shared";
import { describe, expect, it } from "vitest";
import { changedFields, EMPTY_FIELDS, hasContactField, mergeLead } from "./lead-fields";

const lead: Lead = {
  ...EMPTY_FIELDS,
  id: "1",
  name: "Priya Sharma",
  phone: "98450 12345",
  thumbnail: "data:image/jpeg;base64,AA",
  createdAt: "2026-12-31T09:00:00.000Z",
  updatedAt: "2026-12-31T09:00:00.000Z",
  workspaceId: null,
  scannedBy: null,
};
const LATER = "2026-12-31T10:00:00.000Z";

describe("hasContactField", () => {
  it("needs a contact field, not just spaces or notes", () => {
    expect(hasContactField({ ...EMPTY_FIELDS, notes: "Met at expo", name: "  " })).toBe(false);
    expect(hasContactField({ ...EMPTY_FIELDS, phone: "123" })).toBe(true);
  });
});

describe("mergeLead", () => {
  it("applies trimmed edits, can clear a field, and keeps everything else", () => {
    const edits = { ...EMPTY_FIELDS, name: " Priya S. ", notes: "Call Monday" };
    expect(mergeLead(lead, edits, LATER)).toEqual({
      ...lead,
      name: "Priya S.",
      phone: "",
      notes: "Call Monday",
      updatedAt: LATER,
    });
  });

  it("returns the same lead when nothing changed", () => {
    expect(mergeLead(lead, { ...EMPTY_FIELDS, name: "Priya Sharma ", phone: lead.phone }, LATER)).toBe(lead);
  });

  it("does not let extra properties overwrite the id or photo", () => {
    const edits = { ...EMPTY_FIELDS, name: "New", id: "2", thumbnail: "x" };
    expect(mergeLead(lead, edits, LATER)).toMatchObject({ id: "1", thumbnail: lead.thumbnail });
  });
});

describe("changedFields", () => {
  it("gives only what was changed, also when it was cleared", () => {
    expect(changedFields(lead, lead)).toEqual({});
    expect(changedFields(lead, { ...lead, phone: "", notes: "Call Monday" })).toEqual({
      phone: "",
      notes: "Call Monday",
    });
  });
});
