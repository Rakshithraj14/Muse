import type { WorkspaceLead, WorkspaceMember } from "@leadlens/shared";
import { describe, expect, it } from "vitest";
import { choicesFor, groupDuplicates, inviteUrl, memberStats, proposeMerge, readInvitation } from "./team-leads";

let count = 0;
function lead(fields: Partial<WorkspaceLead>): WorkspaceLead {
  count++;
  return {
    id: String(count),
    name: "", phone: "", email: "", company: "", website: "", notes: "",
    status: "follow-up",
    eventId: null, eventName: null, photoKey: null,
    createdAt: new Date(count * 1000).toISOString(), updatedAt: "",
    workspaceId: "w", scannedBy: "asha", scannedByName: "Asha", mergedFrom: [],
    version: 1, deletedAt: null,
    ...fields,
  };
}

describe("groupDuplicates", () => {
  it("finds the same person across teammates, however the number is written", () => {
    const a = lead({ phone: "+91 98450 12345" });
    const b = lead({ phone: "098450-12345", scannedBy: "ravi" });
    const c = lead({ email: "MEERA@x.example" });
    const d = lead({ email: "meera@x.example ", scannedBy: "ravi" });
    const groups = groupDuplicates([d, c, b, a, lead({ name: "Alone" })]);
    expect(groups.map(({ leads, matches }) => [leads, matches])).toEqual([
      [[c, d], ["email"]],
      [[a, b], ["phone"]],
    ]);
  });

  it("joins leads that are only linked through a third one, once", () => {
    const a = lead({ phone: "+91 98450 12345" });
    const b = lead({ phone: "+91 98450 12345", email: "a@x.example" });
    const c = lead({ email: "a@x.example" });
    expect(groupDuplicates([a, b, c])).toMatchObject([{ leads: [a, b, c], matches: ["phone", "email"] }]);
  });

  it("does not take blanks or numbers of two countries with the same ending for a match", () => {
    const leads = [lead({}), lead({}), lead({ phone: "+91 98450 12345" }), lead({ phone: "+44 98450 12345" })];
    expect(groupDuplicates(leads)).toEqual([]);
  });

  it("tells leads with the same id of two people apart, and has a key that ignores the order", () => {
    const a = lead({ id: "same", email: "a@x.example" });
    const b = lead({ id: "same", email: "a@x.example", scannedBy: "ravi" });
    expect(groupDuplicates([a, b])[0]!.key).toBe(groupDuplicates([b, a])[0]!.key);
    expect(groupDuplicates([a, b])[0]!.key).toBe("asha/same ravi/same");
  });

  it("copes with thousands of leads", () => {
    const leads = Array.from({ length: 4000 }, (_, i) => lead({ phone: `+91 98${String(i % 3999).padStart(8, "0")}` }));
    const start = performance.now();
    expect(groupDuplicates(leads)).toHaveLength(1);
    expect(performance.now() - start).toBeLessThan(1500);
  });
});

describe("proposeMerge", () => {
  it("keeps the details of the kept lead, fills its gaps, joins notes and takes the furthest status", () => {
    const keep = lead({ name: "Asha Rao", phone: "+91 98450 12345", notes: "Send pricing", status: "contacted" });
    const other = lead({ name: "A. Rao", phone: "9845012345", company: "Rao", notes: "Send pricing\nMet at 5", status: "follow-up" });
    expect(proposeMerge(keep, [other])).toEqual({
      name: "Asha Rao", phone: "+91 98450 12345", email: "", company: "Rao", website: "",
      notes: "Send pricing\nMet at 5", status: "contacted",
    });
    expect(choicesFor([keep, other], "name")).toEqual(["Asha Rao", "A. Rao"]);
    expect(choicesFor([keep, other], "phone")).toEqual(["+91 98450 12345"]);
  });
});

describe("memberStats", () => {
  const member = (userId: string, role: WorkspaceMember["role"], name = userId): WorkspaceMember =>
    ({ userId, role, name, email: `${userId}@x.example`, joinedAt: "" });

  it("lists everyone, credits merged leads and keeps people who have left", () => {
    const leads = [
      lead({ status: "connected", mergedFrom: [{ userId: "ravi", name: "Ravi", leadId: "9" }] }),
      lead({}),
      lead({ scannedBy: "gone", scannedByName: "Gone" }),
    ];
    const rows = memberStats([member("asha", "owner"), member("ravi", "member", "")], leads);
    expect(rows).toMatchObject([
      { userId: "asha", role: "owner", total: 2, merged: 0, byStatus: { connected: 1, "follow-up": 1, contacted: 0 } },
      { userId: "gone", name: "Gone", role: null, total: 1 },
      { userId: "ravi", name: "ravi@x.example", role: "member", total: 0, merged: 1, lastLeadAt: null },
    ]);
  });
});

describe("invite addresses", () => {
  const id = "0123456789abcdef0123456789abcdef";
  it("are read back, and refused when cut off", () => {
    for (const invitation of [{ kind: "code", code: id }, { kind: "team", id }] as const) {
      const url = inviteUrl("https://app.example.com", invitation);
      expect(readInvitation(new URLSearchParams(url.split("?")[1]))).toEqual(invitation);
    }
    expect(readInvitation(new URLSearchParams(`code=${id.slice(4)}`))).toBeNull();
    expect(readInvitation(new URLSearchParams())).toBeNull();
  });
});
