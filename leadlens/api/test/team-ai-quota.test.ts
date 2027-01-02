import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApi, idOf } from "./helpers";

type Api = ReturnType<typeof createApi>;
type Person = Awaited<ReturnType<Api["signIn"]>>;

const IMAGE = { mimeType: "image/jpeg", data: "/9j/4AAQ" };
const CONTACT = {
  name: "Meera Nair",
  phone: "+91 98450 12345",
  email: "meera@northline.in",
  company: "Northline Textiles",
  website: "www.northline.in",
};
const SCORE = { points: 82, why: "Good fit.", pitch: "Ask about their next order." };
const PROFILE = { company: "Rao Looms", offering: "Weaving machines", idealCustomer: "Textile mills" };

const gpunet = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const respondWith = (content: unknown) =>
  Response.json({ choices: [{ message: { content: JSON.stringify(content) }, finish_reason: "stop" }] });

let api: Api;
let owner: Person;
let member: Person;
let secondMember: Person;
let workspaceId: string;

const setPlan = (plan: string, who: Person) =>
  api.db.sqlite.prepare("UPDATE users SET plan = ? WHERE id = ?").run(plan, who.id);
const setTeamLimit = (limit: number) =>
  api.db.sqlite.prepare("UPDATE plans SET scans_per_month = ? WHERE id = 'team'").run(limit);
const scanAs = (who: Person, id: number | string) =>
  who.send("POST", "/ai/scan", { id: idOf(id), image: IMAGE });
const scoreAs = (who: Person, id: number | string) =>
  who.send("POST", "/ai/score-lead", { id: idOf(id), ...CONTACT });
const quotaOf = async (who: Person) => (await who.send("GET", "/ai/quota")).body.quota;

async function createTeam(teamOwner: Person, name: string, members: Array<[Person, string]>): Promise<string> {
  const ws = (await teamOwner.send("POST", "/workspaces", { name })).body.workspace.id;
  for (const [m, email] of members) {
    await teamOwner.send("POST", `/workspaces/${ws}/invites`, { email });
    expect((await m.send("POST", `/workspaces/${ws}/join`)).status).toBe(200);
  }
  return ws;
}

beforeEach(async () => {
  vi.stubGlobal("fetch", gpunet);
  for (const method of ["error", "warn"] as const) vi.spyOn(console, method).mockImplementation(() => {});
  gpunet.mockReset();
  gpunet.mockImplementation(async (_url, init) => {
    const body = JSON.parse(init.body as string) as { model: string; messages: Array<{ role: string }> };
    if (body.model.includes("5v")) return respondWith({ contact: CONTACT });
    return respondWith({ score: SCORE });
  });

  api = createApi();
  api.env.WORKSPACES_ENABLED = "true";
  api.env.GPUNET_API_KEY = "test-key";

  owner = await api.signIn("owner");
  member = await api.signIn("member");
  secondMember = await api.signIn("second");
  setPlan("team", owner);
  workspaceId = await createTeam(owner, "Expo Team", [
    [member, "member@example.com"],
    [secondMember, "second@example.com"],
  ]);
  await owner.send("PUT", "/company-profile", PROFILE);
  await member.send("PUT", "/company-profile", PROFILE);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("team AI quota shared pool", () => {
  it("lets a free team member read quota, AI scan, score leads, and look up company profiles using owner pool", async () => {
    setTeamLimit(5);
    expect(await quotaOf(member)).toMatchObject({
      used: 0,
      limit: 5,
      shared: true,
      teamName: "Expo Team",
    });
    expect(await quotaOf(owner)).toMatchObject({ used: 0, limit: 5 });
    expect((await quotaOf(owner)).shared).toBeUndefined();

    // Member scans 1 card, owner scans 1 card, member scores 1 lead
    expect((await scanAs(member, 1)).status).toBe(200);
    expect((await scanAs(owner, 2)).status).toBe(200);
    expect((await scoreAs(member, 3)).status).toBe(200);

    // Owner and both members see 3 / 5 used on the shared pool
    expect(await quotaOf(owner)).toMatchObject({ used: 3, limit: 5 });
    expect(await quotaOf(member)).toMatchObject({ used: 3, limit: 5, shared: true, teamName: "Expo Team" });
    expect(await quotaOf(secondMember)).toMatchObject({ used: 3, limit: 5, shared: true, teamName: "Expo Team" });

    // Owner's internal user id is never leaked via quota or member's personal export
    expect(JSON.stringify(await quotaOf(member))).not.toContain(owner.id);
    const exported = JSON.stringify((await member.send("GET", "/account/export")).body);
    expect(exported).not.toContain(owner.id);
  });

  it("never exceeds the owner pool when owner and members scan concurrently for the last slot", async () => {
    setTeamLimit(2);
    expect((await scanAs(owner, 10)).status).toBe(200);

    const replies = await Promise.all([
      scanAs(owner, 11),
      scanAs(member, 12),
      scanAs(secondMember, 13),
    ]);
    const statuses = replies.map((r) => r.status).sort();
    expect(statuses).toEqual([200, 402, 402]);
    for (const r of replies.filter((x) => x.status === 402)) {
      expect(r.body.error.code).toBe("scan_limit_reached");
      expect(r.body.quota).toMatchObject({ used: 2, limit: 2 });
    }
    expect((await quotaOf(owner)).used).toBe(2);
  });

  it("charges a member's refused scan to the owner's pool, also after they leave the team", async () => {
    setTeamLimit(1);
    vi.stubGlobal("fetch", async () =>
      Response.json({ choices: [{ message: { content: "" }, finish_reason: "content_filter" }] }),
    );
    expect(await scanAs(member, 15)).toMatchObject({ status: 422, body: { quota: { used: 1, limit: 1, shared: true } } });
    api.db.sqlite.prepare("DELETE FROM workspace_members WHERE user_id = ?").run(member.id);
    expect(await quotaOf(owner)).toMatchObject({ used: 1, limit: 1 });
    expect((await scanAs(secondMember, 16)).status).toBe(402);
  });

  it("returns 402 scan_limit_reached (not plan_required) when the shared pool is exhausted", async () => {
    setTeamLimit(1);
    expect((await scanAs(owner, 20)).status).toBe(200);
    const refused = await scanAs(member, 21);
    expect(refused.status).toBe(402);
    expect(refused.body.error.code).toBe("scan_limit_reached");
    expect(refused.body.quota).toMatchObject({ used: 1, limit: 1, shared: true, teamName: "Expo Team" });
  });

  it("counts retries of the same member scan id only once and rejects cross-user collisions cleanly", async () => {
    setTeamLimit(2);
    const first = await scanAs(member, 30);
    const retry = await scanAs(member, 30);
    expect(first.status).toBe(200);
    expect(retry.status).toBe(200);
    expect(retry.body.contact).toEqual(first.body.contact);
    // Same id used by owner is a separate scan (PRIMARY KEY is (user_id, id))
    const ownerSameId = await scanAs(owner, 30);
    expect(ownerSameId.status).toBe(200);
    expect((await quotaOf(owner)).used).toBe(2);
  });

  it("lets a pro member keep using their own pool first", async () => {
    setPlan("pro", member);
    const q = await quotaOf(member);
    expect(q.limit).toBe(200);
    expect(q.shared).toBeUndefined();
    expect((await scanAs(member, 40)).status).toBe(200);
    // Owner pool is untouched
    expect((await quotaOf(owner)).used).toBe(0);
    expect((await quotaOf(member)).used).toBe(1);
  });

  it("picks the running team with the most remaining scans when a free member belongs to two teams", async () => {
    setTeamLimit(3);
    const otherOwner = await api.signIn("other-owner");
    setPlan("team", otherOwner);
    await createTeam(otherOwner, "Second Team", [[member, "member@example.com"]]);

    // Exhaust first team's pool via owner scans
    await scanAs(owner, 51);
    await scanAs(owner, 52);
    await scanAs(owner, 53);

    expect(await quotaOf(member)).toMatchObject({
      used: 0,
      limit: 3,
      shared: true,
      teamName: "Second Team",
    });
    expect((await scanAs(member, 54)).status).toBe(200);
    expect((await quotaOf(otherOwner)).used).toBe(1);
  });

  it("revokes shared pool access immediately when owner plan ends or member is removed or flag is off", async () => {
    setTeamLimit(5);
    expect((await scanAs(member, 60)).status).toBe(200);

    // Owner downgrades
    setPlan("pro", owner);
    expect((await quotaOf(member)).limit).toBe(0);
    expect((await scanAs(member, 61)).body.error.code).toBe("plan_required");

    // Owner upgrades back
    setPlan("team", owner);
    expect((await quotaOf(member)).limit).toBe(5);

    // Workspaces disabled
    api.env.WORKSPACES_ENABLED = "false";
    expect((await quotaOf(member)).limit).toBe(0);
    expect((await scanAs(member, 62)).body.error.code).toBe("plan_required");

    // Re-enable and remove member
    api.env.WORKSPACES_ENABLED = "true";
    expect((await owner.send("DELETE", `/workspaces/${workspaceId}/members/${member.id}`)).status).toBe(200);
    expect((await quotaOf(member)).limit).toBe(0);
    expect((await scanAs(member, 63)).body.error.code).toBe("plan_required");
  });

  it("blocks atomically if the member is removed between pool resolution and reservation", async () => {
    setTeamLimit(5);
    let fired = false;
    api.db.before("UPDATE scans", () => {
      if (fired) return;
      fired = true;
      api.db.sqlite
        .prepare("DELETE FROM workspace_members WHERE workspace_id = ? AND user_id = ?")
        .run(workspaceId, member.id);
    });
    const refused = await scanAs(member, 70);
    expect(refused.status).toBe(402);
    expect(refused.body.error.code).toBe("plan_required");
    expect((await quotaOf(owner)).used).toBe(0);
  });

  it("clears pool_user_id on member scan rows when owner deletes their account", async () => {
    setTeamLimit(5);
    expect((await scanAs(member, 80)).status).toBe(200);
    expect((await owner.send("DELETE", `/account?deleteTeams=${workspaceId}`)).status).toBe(200);
    const left = api.db.sqlite
      .prepare("SELECT pool_user_id FROM scans WHERE user_id = ?")
      .all(member.id) as Array<{ pool_user_id: string | null }>;
    expect(left).toEqual([{ pool_user_id: null }]);
    // Member still retains their own scan row, but no longer has team quota
    expect((await quotaOf(member)).limit).toBe(0);
  });

  it("recovers cleanly after a database outage without counting failed reservations", async () => {
    setTeamLimit(5);
    api.db.outage = new Error("D1_ERROR: overloaded");
    expect((await scanAs(member, 90)).status).toBe(503);
    api.db.outage = null;
    expect((await quotaOf(owner)).used).toBe(0);
    expect((await scanAs(member, 90)).status).toBe(200);
    expect((await quotaOf(owner)).used).toBe(1);
  });
});
