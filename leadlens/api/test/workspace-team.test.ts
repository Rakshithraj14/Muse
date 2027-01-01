import { beforeEach, describe, expect, it } from "vitest";
import { createApi, eventInput, idOf, leadInput } from "./helpers";

type Api = ReturnType<typeof createApi>;
type Person = Awaited<ReturnType<Api["signIn"]>>;

const PAST = "2020-01-01T00:00:00.000Z";
let api: Api;
let owner: Person;
let rep: Person;
let other: Person;
let ws: string;

const run = (sql: string, ...values: string[]) => api.db.sqlite.prepare(sql).run(...values);
const seats = (count: number) => run(`UPDATE workspaces SET seat_limit = ${count}`);
const invite = (email: string, role = "member", by = owner) =>
  by.send("POST", `/workspaces/${ws}/invites`, { email, role });
const join = (person: Person) => person.send("POST", `/workspaces/${ws}/join`);
const newLink = async () => (await owner.send("POST", `/workspaces/${ws}/link`)).body.link.code as string;
const joinLink = (person: Person, code: string) => person.send("POST", `/workspace-links/${code}/join`);
const pool = async (person = owner) => (await person.send("GET", `/workspaces/${ws}/leads`)).body.leads;

async function enter(person: Person, sub: string, role = "member") {
  expect((await invite(`${sub}@example.com`, role)).status).toBe(201);
  expect((await join(person)).status).toBe(200);
}

async function share(person: Person, id: string, changes: Record<string, unknown> = {}) {
  await person.send("POST", "/leads", leadInput(id, changes));
  return (await person.send("POST", `/workspaces/${ws}/leads/${id}/share`)).body.lead;
}

beforeEach(async () => {
  api = createApi();
  api.env.WORKSPACES_ENABLED = "true";
  owner = await api.signIn("owner");
  rep = await api.signIn("rep");
  other = await api.signIn("other");
  run("UPDATE users SET plan = 'team' WHERE id = ?", owner.id);
  ws = (await owner.send("POST", "/workspaces", { name: "Expo" })).body.workspace.id;
});

describe("the feature flag", () => {
  it("hides every team route while it is off", async () => {
    api.env.WORKSPACES_ENABLED = undefined;
    const id = idOf(1);
    for (const [method, path, body] of [
      ["GET", "/workspace-invitations"],
      ["GET", `/workspace-links/${id}`],
      ["POST", `/workspace-links/${id}/join`],
      ["GET", `/workspaces/${ws}/invites`],
      ["DELETE", `/workspaces/${ws}/invites/${id}`],
      ["POST", `/workspaces/${ws}/link`],
      ["DELETE", `/workspaces/${ws}/link`],
      ["PATCH", `/workspaces/${ws}/members/x`, { role: "member" }],
      ["POST", `/workspaces/${ws}/merge`, {}],
      ["DELETE", `/workspaces/${ws}/leads/x/${id}`],
    ] as const) {
      const reply = await owner.send(method, path, body);
      expect([path, reply.status, reply.body.error.code]).toEqual([path, 404, "feature_disabled"]);
    }
  });
});

describe("creating a workspace", () => {
  it("makes one when the same request is sent again, also at once", async () => {
    const body = { id: idOf(7), name: "Twice" };
    const replies = await Promise.all([1, 2].map(() => owner.send("POST", "/workspaces", body)));
    expect(replies.map(({ body }) => body.workspace.memberCount)).toEqual([1, 1]);
    expect((await owner.send("GET", "/workspaces")).body.workspaces).toHaveLength(2);
  });

  it("does not open somebody else's workspace by its id", async () => {
    run("UPDATE users SET plan = 'team' WHERE id = ?", rep.id);
    expect((await rep.send("POST", "/workspaces", { id: ws, name: "Mine" })).status).toBe(404);
    expect((await rep.send("GET", "/workspaces")).body.workspaces).toEqual([]);
  });
});

describe("email invites", () => {
  it("show up for the invited person, and end after seven days", async () => {
    const created = (await invite("Rep@Example.com", "manager")).body.invite;
    expect(Date.parse(created.expiresAt) - Date.parse(created.createdAt)).toBe(7 * 86_400_000);
    const { invitations } = (await rep.send("GET", "/workspace-invitations")).body;
    expect(invitations).toMatchObject([
      { workspaceId: ws, workspaceName: "Expo", invitedBy: "owner", role: "manager", expired: false },
    ]);
    expect((await other.send("GET", "/workspace-invitations")).body.invitations).toEqual([]);

    run("UPDATE workspace_invites SET expires_at = ?", PAST);
    expect((await rep.send("GET", "/workspace-invitations")).body.invitations[0].expired).toBe(true);
    const late = await join(rep);
    expect([late.status, late.body.error.code]).toEqual([410, "invite_expired"]);
  });

  it("can be renewed once they have ended, but not while they are open", async () => {
    const first = (await invite("rep@example.com")).body.invite;
    expect((await invite("rep@example.com")).body.error.code).toBe("already_invited");
    run("UPDATE workspace_invites SET expires_at = ?", PAST);
    const again = await invite("rep@example.com", "manager");
    expect(again.status).toBe(201);
    expect(again.body.invite.id).not.toBe(first.id);
    expect((await join(rep)).body.workspace.members[1].role).toBe("manager");
  });

  it("give their seat back once they have ended", async () => {
    seats(2);
    await invite("rep@example.com");
    expect((await invite("other@example.com")).body.error.code).toBe("seat_limit_reached");
    run("UPDATE workspace_invites SET expires_at = ?", PAST);
    expect((await invite("other@example.com")).status).toBe(201);
    // The seat is taken again, so the ended invite cannot be renewed.
    expect((await invite("rep@example.com")).body.error.code).toBe("seat_limit_reached");
  });

  it("can be renewed at the same moment by two managers without a second one", async () => {
    await invite("rep@example.com");
    run("UPDATE workspace_invites SET expires_at = ?", PAST);
    const replies = await Promise.all([invite("rep@example.com"), invite("rep@example.com")]);
    expect(replies.map(({ status }) => status).sort()).toEqual([201, 409]);
    expect((await owner.send("GET", `/workspaces/${ws}/invites`)).body.invites).toHaveLength(1);
  });

  it("cannot be used once revoked, not even at that very moment", async () => {
    const { id } = (await invite("rep@example.com")).body.invite;
    api.db.before("INSERT", () => run("DELETE FROM workspace_invites WHERE id = ?", id));
    const reply = await join(rep);
    expect([reply.status, reply.body.error.code]).toEqual([404, "invite_not_found"]);
    expect((await owner.send("GET", `/workspaces/${ws}`)).body.workspace.memberCount).toBe(1);
    // Again is fine.
    expect((await owner.send("DELETE", `/workspaces/${ws}/invites/${id}`)).status).toBe(200);
  });

  it("make one member when accepted twice at once", async () => {
    await invite("rep@example.com");
    const replies = await Promise.all([join(rep), join(rep)]);
    expect(replies.map(({ status }) => status)).toEqual([200, 200]);
    expect((await owner.send("GET", `/workspaces/${ws}`)).body.workspace.memberCount).toBe(2);
  });
});

describe("the open link", () => {
  it("lets people in as members until it is replaced, turned off or ended", async () => {
    const first = await newLink();
    expect((await rep.send("GET", `/workspace-links/${first}`)).body.invitation).toMatchObject({
      workspaceName: "Expo",
      role: "member",
      expired: false,
    });
    const code = await newLink();
    expect((await joinLink(rep, first)).body.error.code).toBe("link_not_found");
    expect((await joinLink(rep, code)).body.workspace.members[1]).toMatchObject({ userId: rep.id, role: "member" });
    expect((await joinLink(rep, code)).status).toBe(200);

    run("UPDATE workspace_links SET expires_at = ?", PAST);
    expect((await joinLink(other, code)).body.error.code).toBe("invite_expired");
    await owner.send("DELETE", `/workspaces/${ws}/link`);
    expect((await joinLink(other, code)).body.error.code).toBe("link_not_found");
  });

  it("fills the last seat once, and leaves seats of invited people alone", async () => {
    const code = await newLink();
    seats(2);
    const replies = await Promise.all([joinLink(rep, code), joinLink(other, code)]);
    expect(replies.map(({ status }) => status).sort()).toEqual([200, 409]);

    seats(3);
    await invite("late@example.com", "manager");
    const outsider = replies[0]!.status === 200 ? other : rep;
    expect((await joinLink(outsider, code)).body.error.code).toBe("seat_limit_reached");
    // The invited person gets the reserved seat and the role of the invite.
    const late = await api.signIn("late");
    const { members } = (await joinLink(late, code)).body.workspace;
    expect(members.find((member: any) => member.userId === late.id).role).toBe("manager");
  });
});

describe("roles", () => {
  beforeEach(() => enter(rep, "rep"));

  it("keep members out of what managers do", async () => {
    const lead = await share(owner, idOf(1));
    const twin = await share(owner, idOf(2));
    const merge = { keep: pick(lead), duplicates: [pick(twin)], fields: fieldsOf(lead) };
    for (const [method, path, body] of [
      ["GET", `/workspaces/${ws}/invites`],
      ["DELETE", `/workspaces/${ws}/invites/${idOf(1)}`],
      ["POST", `/workspaces/${ws}/link`],
      ["DELETE", `/workspaces/${ws}/link`],
      ["PATCH", `/workspaces/${ws}/members/${rep.id}`, { role: "manager" }],
      ["POST", `/workspaces/${ws}/merge`, merge],
      ["DELETE", `/workspaces/${ws}/leads/${owner.id}/${idOf(1)}`],
    ] as const) {
      expect([path, (await rep.send(method, path, body)).status]).toEqual([path, 403]);
      expect([path, (await other.send(method, path, body)).status]).toEqual([path, 404]);
    }
    expect(await pool()).toHaveLength(2);
  });

  it("are changed by the owner only, and never the owner's own", async () => {
    const change = (by: Person, id: string, role: string) =>
      by.send("PATCH", `/workspaces/${ws}/members/${id}`, { role });
    expect((await change(owner, rep.id, "manager")).body.workspace.members[1].role).toBe("manager");
    expect((await change(rep, owner.id, "member")).status).toBe(403);
    expect((await change(owner, owner.id, "member")).status).toBe(409);
    expect((await change(owner, rep.id, "owner")).status).toBe(400);
    expect((await change(owner, other.id, "member")).body.error.code).toBe("member_not_found");
  });
});

describe("a manager who becomes a member", () => {
  it("leaves no open invites or link behind, but those of others stay", async () => {
    await enter(rep, "rep", "manager");
    const change = (role: string) => owner.send("PATCH", `/workspaces/${ws}/members/${rep.id}`, { role });
    await invite("other@example.com", "manager", rep);
    await invite("kept@example.com");
    const { code } = (await rep.send("POST", `/workspaces/${ws}/link`)).body.link;
    expect((await change("member")).status).toBe(200);
    expect((await join(other)).body.error?.code).toBe("invite_not_found");
    expect((await joinLink(other, code)).body.error?.code).toBe("link_not_found");

    const own = await newLink();
    await change("member");
    const { invites, link } = (await owner.send("GET", `/workspaces/${ws}/invites`)).body;
    expect(invites).toMatchObject([{ email: "kept@example.com" }]);
    expect(link.code).toBe(own);
  });
});

describe("a removed member", () => {
  beforeEach(() => enter(rep, "rep"));
  const remove = () => owner.send("DELETE", `/workspaces/${ws}/members/${rep.id}`);

  it("loses access at once, while their leads and name stay in the pool", async () => {
    await share(rep, idOf(1));
    expect((await remove()).status).toBe(200);
    expect((await rep.send("GET", `/workspaces/${ws}/leads`)).status).toBe(404);
    expect((await rep.send("POST", `/workspaces/${ws}/leads/${idOf(1)}/share`)).status).toBe(404);
    expect(await pool()).toMatchObject([{ scannedBy: rep.id, scannedByName: "rep" }]);
    expect((await remove()).body.error.code).toBe("member_not_found");
  });

  it("cannot come back with the old invite or link, but can be invited again", async () => {
    const code = await newLink();
    await remove();
    expect((await join(rep)).body.error.code).toBe("invite_not_found");
    expect((await joinLink(rep, code)).body.error.code).toBe("link_not_found");
    await enter(rep, "rep", "manager");
  });

  it("cannot come back through an invite they sent to another address of theirs", async () => {
    await owner.send("PATCH", `/workspaces/${ws}/members/${rep.id}`, { role: "manager" });
    expect((await invite("other@example.com", "manager", rep)).status).toBe(201);
    expect((await invite("kept@example.com")).status).toBe(201);
    await remove();
    expect((await join(other)).body.error?.code).toBe("invite_not_found");
    const { invites } = (await owner.send("GET", `/workspaces/${ws}/invites`)).body;
    expect(invites.map(({ email }: { email: string }) => email)).toEqual(["kept@example.com"]);
  });

  it.each(["removed", "made a member"])("cannot invite or make a link while being %s", async (change) => {
    const act = () =>
      change === "removed"
        ? run("DELETE FROM workspace_members WHERE user_id = ?", rep.id)
        : run("UPDATE workspace_members SET role = 'member' WHERE user_id = ?", rep.id);
    const status = change === "removed" ? 404 : 403;
    for (const [word, attempt] of [
      ["INSERT INTO workspace_invites", () => invite("other@example.com", "manager", rep)],
      ["INSERT INTO workspace_links", () => rep.send("POST", `/workspaces/${ws}/link`)],
    ] as const) {
      run("INSERT OR REPLACE INTO workspace_members VALUES (?, ?, 'manager', ?)", ws, rep.id, PAST);
      api.db.before(word, act);
      expect((await attempt()).status).toBe(status);
    }
    expect((await owner.send("GET", `/workspaces/${ws}/invites`)).body).toEqual({ invites: [], link: null });
  });

  it("does not turn the link off by leaving", async () => {
    const code = await newLink();
    expect((await rep.send("DELETE", `/workspaces/${ws}/members/${rep.id}`)).body.workspace).toBeNull();
    expect((await joinLink(other, code)).status).toBe(200);
  });
});

const pick = (lead: any) => ({ scannedBy: lead.scannedBy, id: lead.id, version: lead.version });
const fieldsOf = ({ name, phone, email, company, website, notes, status }: any) =>
  ({ name, phone, email, company, website, notes, status });

describe("the shared pool", () => {
  beforeEach(() => enter(rep, "rep"));

  it("names the event and who scanned, by email if they have no name", async () => {
    await rep.send("POST", "/events", eventInput(idOf(9)));
    await share(rep, idOf(1), { eventId: idOf(9) });
    run("UPDATE users SET name = '' WHERE id = ?", rep.id);
    expect(await pool()).toMatchObject([{ scannedByName: "rep@example.com", eventName: "Textile Expo" }]);
  });

  it("lets go of a lead by its scanner or a manager, and the scanner keeps it", async () => {
    await share(rep, idOf(1));
    await share(rep, idOf(2));
    expect((await rep.send("DELETE", `/workspaces/${ws}/leads/${rep.id}/${idOf(1)}`)).status).toBe(200);
    expect((await owner.send("DELETE", `/workspaces/${ws}/leads/${rep.id}/${idOf(2)}`)).status).toBe(200);
    expect(await pool()).toEqual([]);
    expect((await rep.send("GET", "/leads")).body.items).toHaveLength(2);
  });

  it("does not take a lead from another workspace, and tells a missing lead from a missing team", async () => {
    await share(owner, idOf(1));
    const second = (await owner.send("POST", "/workspaces", { name: "B" })).body.workspace.id;
    const moved = await owner.send("POST", `/workspaces/${second}/leads/${idOf(1)}/share`);
    expect(moved.body.error.code).toBe("shared_elsewhere");
    expect((await owner.send("POST", `/workspaces/${ws}/leads/${idOf(5)}/share`)).body.error.code).toBe("lead_not_found");
    expect((await other.send("POST", `/workspaces/${ws}/leads/${idOf(5)}/share`)).body.error.code).toBe("not_found");
  });
});

describe("merging duplicates", () => {
  let mine: any;
  let theirs: any;
  const merge = (keep: any, duplicates: any[], fields = fieldsOf(keep)) =>
    owner.send("POST", `/workspaces/${ws}/merge`, { keep: pick(keep), duplicates: duplicates.map(pick), fields });

  beforeEach(async () => {
    await enter(rep, "rep");
    // The same id on two devices is possible, as ids are only unique per user.
    mine = await share(owner, idOf(1), { phone: "" });
    theirs = await share(rep, idOf(1), { notes: "Wants samples" });
  });

  it("combines the leads across people, syncs to the scanner and keeps the other's copy", async () => {
    const fields = { ...fieldsOf(mine), phone: theirs.phone, notes: "Wants samples", status: "connected" };
    expect((await merge(mine, [theirs], fields)).status).toBe(200);
    expect(await pool()).toMatchObject([
      { scannedBy: owner.id, ...fields, mergedFrom: [{ userId: rep.id, name: "rep", leadId: idOf(1) }] },
    ]);
    const own = (await owner.send("GET", `/leads?after=${mine.version}.${mine.id}`)).body.items;
    expect(own).toMatchObject([fields]);
    expect((await rep.send("GET", `/leads/${idOf(1)}`)).body).toMatchObject({ workspaceId: null, notes: "Wants samples" });
  });

  it("changes nothing if one of the leads was edited, removed or already merged", async () => {
    await rep.send("PATCH", `/leads/${idOf(1)}`, { version: theirs.version, updatedAt: new Date().toISOString(), name: "New" });
    const stale = await merge(mine, [theirs]);
    expect([stale.status, stale.body.error.code]).toEqual([409, "leads_changed"]);
    const before = await pool();
    expect(before).toHaveLength(2);

    const [current] = before.filter((lead: any) => lead.scannedBy === rep.id);
    const replies = await Promise.all([merge(mine, [current]), merge(current, [mine])]);
    expect(replies.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect(await pool()).toHaveLength(1);
  });

  it("does nothing for a manager who is removed at that very moment", async () => {
    await owner.send("PATCH", `/workspaces/${ws}/members/${rep.id}`, { role: "manager" });
    api.db.before("WITH", () => run("DELETE FROM workspace_members WHERE user_id = ?", rep.id));
    const body = { keep: pick(theirs), duplicates: [pick(mine)], fields: fieldsOf(theirs) };
    expect((await rep.send("POST", `/workspaces/${ws}/merge`, body)).status).toBe(409);
    expect(await pool()).toHaveLength(2);
  });

  it("never writes teammates' details into the lead of someone who has left", async () => {
    await owner.send("DELETE", `/workspaces/${ws}/members/${rep.id}`);
    const refused = await merge(theirs, [mine], { ...fieldsOf(theirs), notes: "Private" });
    expect([refused.status, refused.body.error.code]).toEqual([409, "scanner_left"]);
    expect((await rep.send("GET", `/leads/${idOf(1)}`)).body.notes).toBe("Wants samples");
    expect((await merge(mine, [theirs])).status).toBe(200);
  });

  it("nor if they are removed at that very moment", async () => {
    api.db.before("WITH", () => run("DELETE FROM workspace_members WHERE user_id = ?", rep.id));
    expect((await merge(theirs, [mine])).status).toBe(409);
    expect(await pool()).toHaveLength(2);
  });

  it("gives a teammate's copy back when the kept lead is withdrawn or deleted by its scanner", async () => {
    await merge(theirs, [mine]);
    await rep.send("DELETE", `/workspaces/${ws}/leads/${rep.id}/${idOf(1)}`);
    expect(await pool()).toMatchObject([{ scannedBy: owner.id, mergedFrom: [] }]);

    theirs = (await rep.send("POST", `/workspaces/${ws}/leads/${idOf(1)}/share`)).body.lead;
    [mine] = (await pool()).filter((lead: any) => lead.scannedBy === owner.id);
    await merge(theirs, [mine]);
    const { version } = (await rep.send("GET", `/leads/${idOf(1)}`)).body;
    // An old version deletes nothing, so nothing may come back either.
    expect((await rep.send("DELETE", `/leads/${idOf(1)}?version=${version - 1}`)).status).toBe(409);
    expect(await pool()).toMatchObject([{ scannedBy: rep.id }]);
    expect((await rep.send("DELETE", `/leads/${idOf(1)}?version=${version}`)).status).toBe(200);
    expect(await pool()).toMatchObject([{ scannedBy: owner.id }]);
  });

  it("gives a teammate's copy back when a manager withdraws their own kept lead", async () => {
    await merge(mine, [theirs]);
    await owner.send("DELETE", `/workspaces/${ws}/leads/${owner.id}/${idOf(1)}`);
    expect(await pool()).toMatchObject([{ scannedBy: rep.id, mergedFrom: [] }]);
  });

  it("never puts the copy of someone who has left back into the pool", async () => {
    for (const leaveBy of ["withdraw", "delete"]) {
      const kept = await share(owner, idOf(leaveBy === "withdraw" ? 5 : 6));
      const copy = await share(rep, idOf(leaveBy === "withdraw" ? 5 : 6));
      expect((await merge(kept, [copy])).status).toBe(200);
      await rep.send("DELETE", `/workspaces/${ws}/members/${rep.id}`);
      if (leaveBy === "withdraw") await owner.send("DELETE", `/workspaces/${ws}/leads/${owner.id}/${kept.id}`);
      else {
        const { version } = (await owner.send("GET", `/leads/${kept.id}`)).body;
        expect((await owner.send("DELETE", `/leads/${kept.id}?version=${version}`)).status).toBe(200);
      }
      expect((await rep.send("GET", `/leads/${copy.id}`)).body.workspaceId).toBeNull();
      await enter(rep, "rep");
    }
  });

  it("does not bring back the second scan of whoever withdraws or deletes the contact", async () => {
    for (const how of ["withdraw", "delete"]) {
      const [first, second] = how === "withdraw" ? [11, 12] : [13, 14];
      const kept = await share(rep, idOf(first!));
      expect((await merge(kept, [await share(rep, idOf(second!))])).status).toBe(200);
      const { version } = (await rep.send("GET", `/leads/${kept.id}`)).body;
      const path = how === "withdraw" ? `/workspaces/${ws}/leads/${rep.id}/${kept.id}` : `/leads/${kept.id}?version=${version}`;
      expect((await rep.send("DELETE", path)).status).toBe(200);
      expect((await pool()).map(({ id }: any) => id)).toEqual([idOf(1), idOf(1)]);
      expect((await rep.send("GET", `/leads/${idOf(second!)}`)).body.workspaceId).toBeNull();
    }
  });

  it("is left alone by a withdrawal meant for another workspace", async () => {
    await merge(mine, [theirs]);
    const second = (await owner.send("POST", "/workspaces", { name: "Second" })).body.workspace.id;
    await owner.send("DELETE", `/workspaces/${second}/leads/${owner.id}/${idOf(1)}`);
    expect(await pool()).toMatchObject([{ scannedBy: owner.id, mergedFrom: [{ userId: rep.id }] }]);
  });

  it("does not bring copies back when a manager removes the contact", async () => {
    await merge(theirs, [mine]);
    await owner.send("DELETE", `/workspaces/${ws}/leads/${rep.id}/${idOf(1)}`);
    expect(await pool()).toEqual([]);
  });

  it("keeps credit through a second merge", async () => {
    const third = await share(owner, idOf(3));
    await merge(mine, [theirs]);
    const [kept] = (await pool()).filter((lead: any) => lead.id === mine.id);
    expect((await merge(third, [kept])).status).toBe(200);
    const [last] = await pool();
    expect(last.mergedFrom.map((from: any) => from.userId).sort()).toEqual([owner.id, rep.id].sort());
  });

  it("is not undone by a share request that arrives late, until the kept lead is gone", async () => {
    await merge(mine, [theirs]);
    const theirVersion = (await rep.send("GET", `/leads/${idOf(1)}`)).body.version;
    const again = () => rep.send("POST", `/workspaces/${ws}/leads/${idOf(1)}/share`);
    expect((await again()).body.error.code).toBe("already_merged");
    const [kept] = await pool();
    await owner.send("DELETE", `/leads/${kept.id}?version=${kept.version}`);
    // Theirs is back, in a newer version, and sharing it again changes nothing.
    expect((await rep.send("GET", `/leads/${idOf(1)}`)).body.version).toBeGreaterThan(theirVersion);
    expect((await again()).status).toBe(200);
    expect(await pool()).toMatchObject([{ scannedBy: rep.id, mergedFrom: [] }]);
  });

  it("refuses the same lead twice and leads without contact details", async () => {
    expect((await merge(mine, [mine])).status).toBe(400);
    const empty = { ...fieldsOf(mine), name: "", phone: "", email: "", company: "", website: "" };
    expect((await merge(mine, [theirs], empty)).status).toBe(422);
  });

  it("answers 503 and changes nothing while the database is away", async () => {
    api.db.outage = new Error("D1_ERROR: Network connection lost.");
    expect((await merge(mine, [theirs])).status).toBe(503);
    api.db.outage = null;
    expect(await pool()).toHaveLength(2);
    expect((await merge(mine, [theirs])).status).toBe(200);
  });
});
