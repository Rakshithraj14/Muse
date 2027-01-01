import { beforeEach, describe, expect, it } from "vitest";
import migration from "../migrations/0012_team_owner_only.sql?raw";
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
const plan = (person: Person, name: string) => run("UPDATE users SET plan = ? WHERE id = ?", name, person.id);
const invite = (email: string, by = owner) => by.send("POST", `/workspaces/${ws}/invites`, { email });
const join = (person: Person) => person.send("POST", `/workspaces/${ws}/join`);
const newLink = async () => (await owner.send("POST", `/workspaces/${ws}/link`)).body.link.code as string;
const joinLink = (person: Person, code: string) => person.send("POST", `/workspace-links/${code}/join`);
const pool = async (person = owner) => (await person.send("GET", `/workspaces/${ws}/leads`)).body.leads;

async function enter(person: Person, sub: string) {
  expect((await invite(`${sub}@example.com`)).status).toBe(201);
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
      ["POST", `/workspaces/${ws}/transfer`, { userId: "x" }],
      ["DELETE", `/workspaces/${ws}/transfer`],
      ["POST", `/workspaces/${ws}/transfer/accept`],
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
    const created = (await invite("Rep@Example.com")).body.invite;
    expect(Date.parse(created.expiresAt) - Date.parse(created.createdAt)).toBe(7 * 86_400_000);
    const { invitations } = (await rep.send("GET", "/workspace-invitations")).body;
    expect(invitations).toMatchObject([
      { workspaceId: ws, workspaceName: "Expo", invitedBy: "owner", role: "member", expired: false },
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
    const again = await invite("rep@example.com");
    expect(again.status).toBe(201);
    expect(again.body.invite.id).not.toBe(first.id);
    expect((await join(rep)).body.workspace.members[1].role).toBe("member");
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

  it("can be renewed at the same moment without a second one", async () => {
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
    await invite("late@example.com");
    const outsider = replies[0]!.status === 200 ? other : rep;
    expect((await joinLink(outsider, code)).body.error.code).toBe("seat_limit_reached");
    // The invited person gets the reserved seat.
    const late = await api.signIn("late");
    const { members } = (await joinLink(late, code)).body.workspace;
    expect(members.find((member: any) => member.userId === late.id).role).toBe("member");
  });
});

describe("roles", () => {
  beforeEach(() => enter(rep, "rep"));

  it("keep members out of what the owner does", async () => {
    const lead = await share(owner, idOf(1));
    const twin = await share(owner, idOf(2));
    const merge = { keep: pick(lead), duplicates: [pick(twin)], fields: fieldsOf(lead) };
    for (const [method, path, body] of [
      ["GET", `/workspaces/${ws}/invites`],
      ["POST", `/workspaces/${ws}/invites`, { email: "x@example.com" }],
      ["DELETE", `/workspaces/${ws}/invites/${idOf(1)}`],
      ["POST", `/workspaces/${ws}/link`],
      ["DELETE", `/workspaces/${ws}/link`],
      ["DELETE", `/workspaces/${ws}/members/${owner.id}`],
      ["POST", `/workspaces/${ws}/transfer`, { userId: rep.id }],
      ["POST", `/workspaces/${ws}/merge`, merge],
      ["DELETE", `/workspaces/${ws}/leads/${owner.id}/${idOf(1)}`],
    ] as const) {
      const isOwnerRow = method === "DELETE" && path.endsWith(`/members/${owner.id}`);
      expect([path, (await rep.send(method, path, body)).status]).toEqual([path, isOwnerRow ? 409 : 403]);
      expect([path, (await other.send(method, path, body)).status]).toEqual([path, 404]);
    }
    expect(await pool()).toHaveLength(2);
  });

  it("are owner and member only", async () => {
    const asManager = await owner.send("POST", `/workspaces/${ws}/invites`, { email: "x@example.com", role: "manager" });
    expect(asManager.status).toBe(400);
    // An older copy of the app still sends the role.
    const old = await owner.send("POST", `/workspaces/${ws}/invites`, { email: "x@example.com", role: "member" });
    expect(old.status).toBe(201);
    const promote = await owner.send("PATCH", `/workspaces/${ws}/members/${rep.id}`, { role: "manager" });
    expect(promote.status).toBe(405);
  });

  it("give someone who was a manager before nothing but membership", async () => {
    const left = () => api.db.sqlite.prepare("SELECT role FROM workspace_members ORDER BY role").all();
    run("UPDATE workspace_members SET role = 'manager' WHERE user_id = ?", rep.id);
    run("INSERT INTO workspace_invites VALUES ('i', ?, 'x@example.com', 'manager', ?, ?, NULL, '2999')", ws, rep.id, PAST);
    run("INSERT INTO workspace_links VALUES (?, 'c', ?, ?, '2999')", ws, rep.id, PAST);
    // Written by the old code after the migration ran.
    expect((await invite("y@example.com", rep)).status).toBe(403);
    expect((await rep.send("GET", `/workspaces/${ws}`)).body.workspace.members[1].role).toBe("member");
    // The migration itself.
    api.db.sqlite.exec(migration.split("-- The owner offers")[0]!);
    expect(left()).toEqual([{ role: "member" }, { role: "owner" }]);
    expect((await owner.send("GET", `/workspaces/${ws}/invites`)).body).toEqual({ invites: [], link: null });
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
    await enter(rep, "rep");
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

  it("lets go of a lead by its scanner or the owner, and the scanner keeps it", async () => {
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

  it("keeps the voice notes of all merged leads, each once, also if some are unreadable", async () => {
    const note = (n: number, hour: number) => ({ id: idOf(n), text: `Note ${n}`, createdAt: `2026-12-01T0${hour}:00:00.000Z` });
    const set = (notes: unknown, userId: string, id: string) =>
      api.db.sqlite.prepare("UPDATE leads SET voice_notes = ? WHERE user_id = ? AND id = ?")
        .run(typeof notes === "string" ? notes : JSON.stringify(notes), userId, id);
    set([note(1, 1), note(3, 3)], mine.scannedBy, mine.id);
    set([note(2, 2), note(3, 3)], theirs.scannedBy, theirs.id);
    expect((await merge(mine, [theirs])).status).toBe(200);
    const kept = (await owner.send("GET", `/leads/${mine.id}`)).body;
    expect(kept.voiceNotes).toEqual([note(1, 1), note(2, 2), note(3, 3)]);

    const third = await share(rep, idOf(7));
    set("{broken", rep.id, idOf(7));
    const current = (await pool()).find(({ id }: any) => id === mine.id);
    expect((await merge(current, [third])).status).toBe(200);
    expect((await owner.send("GET", `/leads/${mine.id}`)).body.voiceNotes).toHaveLength(3);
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

  it("does nothing for an owner who hands the team over at that very moment", async () => {
    api.db.before("WITH", () => run("UPDATE workspace_members SET role = 'member' WHERE user_id = ?", owner.id));
    expect((await merge(mine, [theirs])).status).toBe(409);
    run("UPDATE workspace_members SET role = 'owner' WHERE user_id = ?", owner.id);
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

  it("gives a teammate's copy back when the owner withdraws their own kept lead", async () => {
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

  it("does not bring copies back when the owner removes the contact", async () => {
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

describe("once the owner's Team plan has ended", () => {
  const code = async (reply: Promise<any>) => {
    const { status, body } = await reply;
    return [status, body.error?.code];
  };
  const PAUSED = [402, "team_plan_ended"];

  beforeEach(async () => {
    await enter(rep, "rep");
    await share(rep, idOf(1));
    await share(owner, idOf(1));
  });

  it.each(["free", "pro"])("on %s the team can be read by everyone in it, but takes nothing new", async (name) => {
    const link = await newLink();
    await invite("other@example.com");
    await rep.send("POST", "/leads", leadInput(idOf(2)));
    plan(owner, name);

    expect((await rep.send("GET", "/workspaces")).body.workspaces).toMatchObject([{ id: ws, plan: name }]);
    for (const person of [owner, rep]) expect(await pool(person)).toHaveLength(2);

    const [a, b] = await pool();
    const merge = { keep: pick(a), duplicates: [pick(b)], fields: fieldsOf(a) };
    expect(await code(rep.send("POST", `/workspaces/${ws}/leads/${idOf(2)}/share`))).toEqual(PAUSED);
    expect(await code(invite("new@example.com"))).toEqual(PAUSED);
    expect(await code(owner.send("POST", `/workspaces/${ws}/link`))).toEqual(PAUSED);
    expect(await code(join(other))).toEqual(PAUSED);
    expect(await code(joinLink(other, link))).toEqual(PAUSED);
    expect(await code(owner.send("POST", `/workspaces/${ws}/merge`, merge))).toEqual(PAUSED);
    expect(await code(owner.send("DELETE", `/workspaces/${ws}/leads/${rep.id}/${idOf(1)}`))).toEqual(PAUSED);
    expect(await pool()).toHaveLength(2);

    // Strangers still learn nothing about it.
    expect((await other.send("POST", `/workspaces/${ws}/leads/${idOf(2)}/share`)).status).toBe(404);
  });

  it("people can still withdraw their own scans, leave, and be removed", async () => {
    const { id } = (await invite("x@example.com")).body.invite;
    await newLink();
    plan(owner, "free");
    expect((await rep.send("DELETE", `/workspaces/${ws}/leads/${rep.id}/${idOf(1)}`)).status).toBe(200);
    expect((await owner.send("DELETE", `/workspaces/${ws}/invites/${id}`)).status).toBe(200);
    expect((await owner.send("DELETE", `/workspaces/${ws}/link`)).status).toBe(200);
    expect((await owner.send("DELETE", `/workspaces/${ws}/members/${rep.id}`)).status).toBe(200);
  });

  it("everything works again after a renewal, with nothing lost", async () => {
    await invite("other@example.com");
    plan(owner, "free");
    expect((await join(other)).status).toBe(402);
    plan(owner, "team");
    expect((await join(other)).status).toBe(200);
    expect(await pool(other)).toHaveLength(2);
  });

  it("follows the paid period by the minute, and a paid plan of a member does not help", async () => {
    const period = (end: string) =>
      run(`INSERT OR REPLACE INTO subscriptions (user_id, plan, period_end, version, updated_at)
           VALUES (?, 'team', ?, 1, ?)`, owner.id, end, PAST);
    plan(owner, "free");
    plan(rep, "team");
    period(new Date(Date.now() + 60_000).toISOString());
    expect((await share(rep, idOf(3))).workspaceId).toBe(ws);
    period(new Date(Date.now() - 1).toISOString());
    await rep.send("POST", "/leads", leadInput(idOf(4)));
    expect(await code(rep.send("POST", `/workspaces/${ws}/leads/${idOf(4)}/share`))).toEqual(PAUSED);
  });

  it("is checked again in the write itself", async () => {
    const link = await newLink();
    await invite("other@example.com");
    await rep.send("POST", "/leads", leadInput(idOf(5)));
    const late = await api.signIn("late");
    for (const [word, attempt] of [
      ["INSERT INTO workspace_invites", () => invite("new@example.com")],
      ["INSERT INTO workspace_links", () => owner.send("POST", `/workspaces/${ws}/link`)],
      ["INSERT INTO workspace_members", () => join(other)],
      ["INSERT INTO workspace_members", () => joinLink(late, link)],
      ["UPDATE leads", () => rep.send("POST", `/workspaces/${ws}/leads/${idOf(5)}/share`)],
    ] as const) {
      plan(owner, "team");
      api.db.before(word, () => plan(owner, "free"));
      expect(await code(attempt())).toEqual(PAUSED);
    }
    expect((await owner.send("GET", `/workspaces/${ws}`)).body.workspace.memberCount).toBe(2);
    expect(await pool()).toHaveLength(2);
  });
});

describe("handing the team over", () => {
  const offer = (to: Person, by = owner) => by.send("POST", `/workspaces/${ws}/transfer`, { userId: to.id });
  const end = (by: Person) => by.send("DELETE", `/workspaces/${ws}/transfer`);
  const accept = (by: Person) => by.send("POST", `/workspaces/${ws}/transfer/accept`);
  const transferFor = async (person: Person) => (await person.send("GET", `/workspaces/${ws}`)).body.workspace.transfer;
  const roles = async () => {
    const { ownerId, members } = (await rep.send("GET", `/workspaces/${ws}`)).body.workspace;
    return [ownerId, Object.fromEntries(members.map(({ userId, role }: any) => [userId, role]))];
  };

  beforeEach(async () => {
    await enter(rep, "rep");
    plan(rep, "team");
  });

  it("swaps the roles once the member accepts, and not before", async () => {
    await enter(other, "other");
    const offered = await offer(rep);
    expect(offered.status).toBe(201);
    expect(offered.body.workspace.transfer.toUserId).toBe(rep.id);
    expect((await transferFor(rep)).toUserId).toBe(rep.id);
    expect(await transferFor(other)).toBeNull();
    expect((await roles())[0]).toBe(owner.id);

    const taken = await accept(rep);
    expect(taken.status).toBe(200);
    expect(taken.body.workspace).toMatchObject({ ownerId: rep.id, plan: "team", transfer: null });
    expect(await roles()).toEqual([rep.id, { [owner.id]: "member", [rep.id]: "owner", [other.id]: "member" }]);
    expect((await invite("new@example.com")).status).toBe(403);
    expect((await invite("new@example.com", rep)).status).toBe(201);
    // The team runs on the plan of the new owner now.
    plan(owner, "free");
    expect((await share(owner, idOf(1))).workspaceId).toBe(ws);
    // The old owner can leave, the new one cannot.
    expect((await owner.send("DELETE", `/workspaces/${ws}/members/${owner.id}`)).status).toBe(200);
    expect((await rep.send("DELETE", `/workspaces/${ws}/members/${rep.id}`)).body.error.code).toBe("cannot_remove_owner");
  });

  it("gets a team going again whose owner no longer pays", async () => {
    plan(owner, "free");
    expect((await offer(rep)).status).toBe(201);
    expect((await accept(rep)).body.workspace.plan).toBe("team");
  });

  it("needs the Team plan of the member, and the offer waits for it", async () => {
    await offer(rep);
    for (const name of ["free", "pro"]) {
      plan(rep, name);
      const refused = await accept(rep);
      expect([refused.status, refused.body.error.code]).toEqual([402, "plan_required"]);
    }
    expect((await roles())[0]).toBe(owner.id);
    plan(rep, "team");
    expect((await accept(rep)).status).toBe(200);
  });

  it("can only be offered by the owner to a member, and accepted by that member", async () => {
    expect((await offer(other)).body.error.code).toBe("member_not_found");
    expect((await offer(owner)).body.error.code).toBe("already_owner");
    expect((await offer(rep, rep)).status).toBe(403);
    expect((await offer(rep, other)).status).toBe(404);
    expect((await accept(rep)).body.error.code).toBe("transfer_not_found");
    await enter(other, "other");
    plan(other, "team");
    await offer(rep);
    expect((await accept(other)).body.error.code).toBe("transfer_not_found");
    // Somebody it is not for cannot end it either.
    expect((await end(other)).status).toBe(200);
    expect((await transferFor(rep)).toUserId).toBe(rep.id);
  });

  it("is over when taken back, declined, offered to someone else or after seven days", async () => {
    await enter(other, "other");
    for (const stop of [() => end(owner), () => end(rep), () => offer(other)]) {
      await offer(rep);
      expect((await stop()).status).toBeLessThan(300);
      expect((await accept(rep)).body.error.code).toBe("transfer_not_found");
    }
    await offer(rep);
    run("UPDATE workspace_transfers SET expires_at = ?", PAST);
    expect(await transferFor(owner)).toBeNull();
    expect((await accept(rep)).body.error.code).toBe("transfer_expired");
    expect((await roles())[0]).toBe(owner.id);
  });

  it("does not survive the member leaving and coming back", async () => {
    await offer(rep);
    await owner.send("DELETE", `/workspaces/${ws}/members/${rep.id}`);
    expect((await accept(rep)).status).toBe(404);
    await enter(rep, "rep");
    expect((await accept(rep)).body.error.code).toBe("transfer_not_found");
  });

  it("ends the invites and the link of the old owner", async () => {
    await invite("other@example.com");
    const link = await newLink();
    await offer(rep);
    await accept(rep);
    expect((await join(other)).body.error.code).toBe("invite_not_found");
    expect((await joinLink(other, link)).body.error.code).toBe("link_not_found");
  });

  it("makes one owner when accepted twice at once, and again after a lost answer", async () => {
    await offer(rep);
    const replies = await Promise.all([accept(rep), accept(rep)]);
    expect(replies.map(({ status }) => status)).toEqual([200, 200]);
    expect((await accept(rep)).status).toBe(200);
    expect(await roles()).toEqual([rep.id, { [owner.id]: "member", [rep.id]: "owner" }]);
  });

  it("is also accepted when the same request was carried out just before the offer is looked for", async () => {
    await offer(rep);
    api.db.before("SELECT * FROM workspace_transfers", () => {
      run("UPDATE workspaces SET owner_id = ?", rep.id);
      run("UPDATE workspace_members SET role = CASE WHEN user_id = ? THEN 'owner' ELSE 'member' END", rep.id);
      run("DELETE FROM workspace_transfers");
    });
    const { status, body } = await accept(rep);
    expect([status, body.workspace?.ownerId]).toEqual([200, rep.id]);
  });

  it("changes nothing when it is taken back, or the member removed, at the very moment of accepting", async () => {
    for (const sql of ["DELETE FROM workspace_transfers", `DELETE FROM workspace_members WHERE user_id = '${rep.id}'`]) {
      await offer(rep);
      api.db.before("UPDATE workspaces", () => run(sql));
      expect((await accept(rep)).status).toBe(404);
      const { ownerId, members } = (await owner.send("GET", `/workspaces/${ws}`)).body.workspace;
      expect([ownerId, members[0].role]).toEqual([owner.id, "owner"]);
    }
  });

  it("is never undone by a removal that was on its way", async () => {
    await offer(rep);
    // The member accepts just before the owner's removal of them is written.
    api.db.before("DELETE FROM workspace_members", () => {
      run("UPDATE workspaces SET owner_id = ?", rep.id);
      run("UPDATE workspace_members SET role = CASE WHEN user_id = ? THEN 'owner' ELSE 'member' END", rep.id);
    });
    expect((await owner.send("DELETE", `/workspaces/${ws}/members/${rep.id}`)).status).toBe(403);
    expect((await roles())[0]).toBe(rep.id);
  });

  it("answers 503 and changes nothing while the database is away", async () => {
    await offer(rep);
    api.db.outage = new Error("D1_ERROR: Network connection lost.");
    expect((await accept(rep)).status).toBe(503);
    api.db.outage = null;
    expect((await roles())[0]).toBe(owner.id);
    expect((await accept(rep)).status).toBe(200);
  });
});
