import { beforeEach, describe, expect, it, vi } from "vitest";
import { memoryStorage } from "./memory-storage";
import { ApiClient } from "./sync/api-client";
import { TeamStore, teamErrorText } from "./team-store";

// The real API on an in-memory database, as in sync/contract.test.ts.
const files = import.meta.glob<any>("../../../api/{test/helpers,src/auth/session}.ts");
const { createApi, idOf, leadInput } = await files["../../../api/test/helpers.ts"]!();
const { createSession } = await files["../../../api/src/auth/session.ts"]!();

let api: any;
let requests: string[];
/** Runs before the API sees a request; throw to lose the request. */
let before: (request: string) => void | Promise<void>;
/** Runs after the API has answered; throw to lose only the answer. */
let after: (request: string) => void | Promise<void>;

const fakeFetch = (async (url: string, init: RequestInit) => {
  const path = url.replace("https://api.example.com", "");
  const request = `${init.method} ${path}`;
  requests.push(request);
  await before(request);
  const reply = await api.send(init.method, path, { body: init.body, headers: init.headers });
  await after(request);
  return new Response(JSON.stringify(reply.body), { status: reply.status });
}) as unknown as typeof fetch;

async function person(sub: string, storage = memoryStorage()) {
  const { id, send } = await api.signIn(sub);
  let session: { token: string; userId: string } | null = { token: (await createSession(id, api.env)).token, userId: id };
  const leads = new Set<string>();
  let account = id;
  const onSignedOut = vi.fn();
  const onLeadsChanged = vi.fn();
  const open = () =>
    new TeamStore({
      storage,
      api: new ApiClient("https://api.example.com", fakeFetch),
      session: () => session,
      accountId: () => account,
      hasLead: (lead) => leads.has(lead),
      onSignedOut,
      onLeadsChanged,
    });
  return {
    id, send, storage, open, onSignedOut, onLeadsChanged, leads,
    store: open(),
    /** Saves a lead on the device, and in the account unless it is still waiting for the sync. */
    async scan(lead: string, isSynced = true) {
      leads.add(lead);
      if (isSynced) await send("POST", "/leads", leadInput(lead));
    },
    use(next: typeof session) {
      session = next;
      if (next) account = next.userId;
    },
  };
}
type Person = Awaited<ReturnType<typeof person>>;

const offline = () => {
  throw new TypeError("Failed to fetch");
};
const nothing = () => {};
const setPlan = ({ id }: Person, plan: string) =>
  api.db.sqlite.prepare("UPDATE users SET plan = ? WHERE id = ?").run(plan, id);
const teamId = ({ store }: Person) => store.getStatus().active!.id;

async function pair() {
  const owner = await person("owner");
  api.db.sqlite.prepare("UPDATE users SET plan = 'team'").run();
  await owner.store.refresh();
  await owner.store.create(idOf(1), "Expo");
  const rep = await person("rep");
  await owner.store.invite("rep@example.com");
  await rep.store.refresh();
  await rep.store.acceptInvitation(teamId(owner));
  return { owner, rep };
}

beforeEach(() => {
  api = createApi();
  api.env.WORKSPACES_ENABLED = "true";
  requests = [];
  before = after = nothing;
});

describe("whether teams show at all", () => {
  it("is no while the API has them switched off or nobody is signed in", async () => {
    api.env.WORKSPACES_ENABLED = "false";
    const { store, use } = await person("owner");
    await store.refresh();
    expect(store.getStatus().isAvailable).toBe(false);
    api.env.WORKSPACES_ENABLED = "true";
    await store.refresh();
    expect(store.getStatus()).toMatchObject({ isAvailable: true, workspaces: [], active: null });
    use(null);
    expect(store.getStatus()).toMatchObject({ isAvailable: false, workspaces: null });
  });

  it("asks the API once per session, also if the screen looked first", async () => {
    const { store } = await person("owner");
    store.getStatus();
    store.sessionChanged();
    store.sessionChanged();
    await vi.waitFor(() => expect(store.getStatus().phase).toBe("ready"));
    expect(requests).toEqual(["GET /workspaces", "GET /workspace-invitations"]);
  });
});

describe("creating and joining", () => {
  it("makes one workspace when the answer got lost and the form is sent again", async () => {
    const { store } = await person("owner");
    api.db.sqlite.prepare("UPDATE users SET plan = 'team'").run();
    after = offline;
    await expect(store.create(idOf(1), "Expo")).rejects.toThrow("No answer");
    after = nothing;
    await store.create(idOf(1), "Expo");
    await store.refresh();
    expect(store.getStatus().workspaces).toHaveLength(1);
    expect(store.getStatus().workspace?.name).toBe("Expo");
  });

  it("tells why a plan, an expired invite or a used-up workspace stops it", async () => {
    const { owner } = await pair();
    const late = await person("late");
    const errorOf = (work: Promise<unknown>) => work.then(() => "", teamErrorText);
    api.db.sqlite.prepare("UPDATE users SET plan = 'free' WHERE id = ?").run(late.id);
    expect(await errorOf(late.store.create(idOf(2), "Mine"))).toBe("Team workspaces require the Team plan.");
    await owner.store.invite("late@example.com");
    api.db.sqlite.prepare("UPDATE workspace_invites SET expires_at = '2020-01-01T00:00:00.000Z'").run();
    expect(await errorOf(late.store.acceptInvitation(teamId(owner)))).toContain("expired");
    api.db.sqlite.prepare("UPDATE workspaces SET seat_limit = 2").run();
    await owner.store.replaceLink();
    const { code } = owner.store.getStatus().invites!.link!;
    expect(await errorOf(late.store.joinByLink(code))).toContain("no open seats");
    before = offline;
    expect(await errorOf(late.store.joinByLink(code))).toContain("No connection");
  });

  it("keeps a workspace that was just made when an older list arrives after it", async () => {
    const { store } = await person("owner");
    api.db.sqlite.prepare("UPDATE users SET plan = 'team'").run();
    let release = nothing;
    after = (request) => (request === "GET /workspaces" ? new Promise<void>((resolve) => (release = resolve)) : undefined);
    const slow = store.refresh();
    await vi.waitFor(() => expect(release).not.toBe(nothing));
    await store.create(idOf(1), "Expo");
    release();
    await slow;
    expect(store.getStatus()).toMatchObject({ workspace: { name: "Expo" }, lostAccessTo: null });
  });
});

describe("a removed member", () => {
  it("is sent back to the personal space, without the leads and with nothing left to share", async () => {
    const { owner, rep } = await pair();
    await owner.scan(idOf(1));
    owner.store.share([idOf(1)]);
    await owner.store.drain();
    await rep.store.loadLeads();
    expect(rep.store.getStatus().leads).toHaveLength(1);

    await rep.scan(idOf(2), false);
    rep.store.share([idOf(2)]);
    await rep.store.drain();
    expect(rep.store.getStatus().waiting).toHaveLength(1);

    await owner.store.removeMember(rep.id);
    await rep.store.loadLeads();
    expect(rep.store.getStatus()).toMatchObject({ active: null, leads: null, waiting: [], lostAccessTo: "Expo" });
    expect(rep.storage.getItem("leadlens.team.v1")).toContain('"outbox":[]');
  });

  it("keeps the workspace when the API is only in trouble", async () => {
    const { rep } = await pair();
    await rep.store.loadLeads();
    api.db.outage = new Error("D1_ERROR: Network connection lost.");
    await rep.store.reload();
    expect(rep.store.getStatus()).toMatchObject({ phase: "failed", leadsPhase: "failed", lostAccessTo: null, leads: [] });
    expect(rep.store.getStatus().active?.name).toBe("Expo");
    api.db.outage = null;
    await rep.store.reload();
    expect(rep.store.getStatus()).toMatchObject({ phase: "ready", leadsPhase: "ready" });
  });

});

describe("handing the team over", () => {
  it("is offered, needs the Team plan of the new owner, and swaps the roles", async () => {
    const { owner, rep } = await pair();
    await owner.store.offerTeam(rep.id);
    expect(owner.store.getStatus().workspace?.transfer?.toUserId).toBe(rep.id);
    await rep.store.refresh();
    expect(rep.store.getStatus().workspace?.transfer?.toUserId).toBe(rep.id);

    setPlan(rep, "free");
    await expect(rep.store.acceptTeam()).rejects.toMatchObject({ code: "plan_required" });
    expect(rep.store.getStatus().workspace?.ownerId).toBe(owner.id);

    setPlan(rep, "team");
    await rep.store.acceptTeam();
    expect(rep.store.getStatus().workspace).toMatchObject({ ownerId: rep.id, transfer: null });
  });

  it("shows the old owner how things are once an action is refused", async () => {
    const { owner, rep } = await pair();
    await owner.store.offerTeam(rep.id);
    setPlan(rep, "team");
    await rep.store.acceptTeam();
    await expect(owner.store.invite("x@example.com")).rejects.toThrow("Only the owner");
    expect(owner.store.getStatus().workspace).toMatchObject({ ownerId: rep.id });
  });

  it("does nothing twice after a lost answer, and is gone once taken back", async () => {
    const { owner, rep } = await pair();
    await owner.store.offerTeam(rep.id);
    await owner.store.endOffer();
    await expect(rep.store.acceptTeam()).rejects.toThrow("took this offer back");

    await owner.store.offerTeam(rep.id);
    setPlan(rep, "team");
    after = (request) => (request.endsWith("/accept") ? offline() : undefined);
    await expect(rep.store.acceptTeam()).rejects.toThrow("No answer");
    after = nothing;
    await rep.store.acceptTeam();
    expect(rep.store.getStatus().workspace?.ownerId).toBe(rep.id);
  });

  it("gets a paused team going again, with the scans that waited for it", async () => {
    const { owner, rep } = await pair();
    await rep.scan(idOf(1));
    setPlan(owner, "free");
    rep.store.share([idOf(1)]);
    await rep.store.drain();
    expect(rep.store.getStatus()).toMatchObject({ isPaused: true, waiting: [idOf(1)] });
    await owner.store.offerTeam(rep.id);
    setPlan(rep, "team");
    await rep.store.acceptTeam();
    await vi.waitFor(() => expect(rep.store.getStatus()).toMatchObject({ isPaused: false, waiting: [] }));
  });
});

describe("a team whose plan has ended", () => {
  it("takes no more scans, also offline after a restart, and still shows its leads", async () => {
    const { owner, rep } = await pair();
    await owner.scan(idOf(1));
    owner.store.share([idOf(1)]);
    await owner.store.drain();
    setPlan(owner, "free");
    await rep.store.reload();
    await rep.store.loadLeads();
    expect(rep.store.getStatus()).toMatchObject({ isPaused: true, leads: [{ id: idOf(1) }], active: { name: "Expo" } });
    expect(rep.store.destination()).toBeNull();
    rep.store.share([idOf(2)]);
    expect(rep.store.getStatus().waiting).toEqual([]);

    before = offline;
    const restarted = rep.open();
    await restarted.refresh();
    expect(restarted.getStatus()).toMatchObject({ isPaused: true, workspace: null });
    expect(restarted.destination()).toBeNull();

    before = nothing;
    setPlan(owner, "team");
    await restarted.reload();
    expect(restarted.destination()?.name).toBe("Expo");
  });

  it("keeps what was scanned before the device knew, without holding up another team", async () => {
    const { owner, rep } = await pair();
    await rep.scan(idOf(1), false);
    rep.store.share([idOf(1)]);
    await rep.store.drain();
    setPlan(rep, "team");
    await rep.store.create(idOf(9), "Second");
    for (const id of [1, 2]) await rep.scan(idOf(id));
    rep.store.share([idOf(2)]);
    setPlan(owner, "free");
    await rep.store.drain();
    await rep.store.loadLeads();
    expect(rep.store.getStatus()).toMatchObject({ waiting: [], leads: [{ id: idOf(2) }], isPaused: false });

    rep.store.select(idOf(1));
    expect(rep.store.getStatus()).toMatchObject({ waiting: [idOf(1)], isPaused: true });
    // Renewed while this device still thinks that it is paused.
    setPlan(owner, "team");
    await rep.store.drain();
    expect(rep.store.getStatus()).toMatchObject({ waiting: [], isPaused: false });
  });

  it("is noticed by a page that stays open, without asking all the time", async () => {
    const { owner, rep } = await pair();
    requests = [];
    rep.store.refreshAfter(60_000);
    expect(requests).toEqual([]);
    setPlan(owner, "free");
    rep.store.refreshAfter(0);
    await vi.waitFor(() => expect(rep.store.getStatus().isPaused).toBe(true));
  });

  it("is not paused just because the API has a problem", async () => {
    const { rep } = await pair();
    api.db.outage = new Error("D1_ERROR: Network connection lost.");
    await rep.store.reload();
    expect(rep.store.getStatus().isPaused).toBe(false);
    expect(rep.store.destination()?.name).toBe("Expo");
  });
});

describe("offline", () => {
  it("knows the workspace by name after a restart, and loads it when back", async () => {
    const { rep } = await pair();
    before = offline;
    const restarted = rep.open();
    await Promise.all([restarted.refresh(), restarted.loadLeads()]);
    expect(restarted.getStatus()).toMatchObject({
      isAvailable: true, active: { name: "Expo" }, workspace: null, phase: "offline", leadsPhase: "offline",
    });
    before = nothing;
    await restarted.reload();
    expect(restarted.getStatus()).toMatchObject({ workspace: { name: "Expo" }, leads: [], leadsPhase: "ready" });
  });

  it("keeps a scan for the team until it is in the account, also over a restart", async () => {
    const { owner, rep } = await pair();
    before = offline;
    await rep.scan(idOf(1), false);
    rep.store.share([idOf(1)]);
    rep.store.share([idOf(1)]);
    await rep.store.drain();
    const restarted = rep.open();
    expect(restarted.getStatus().waiting).toEqual([idOf(1)]);

    before = nothing;
    await restarted.drain();
    expect(restarted.getStatus().waiting).toHaveLength(1);
    await rep.scan(idOf(1));
    await restarted.drain();
    expect(restarted.getStatus().waiting).toEqual([]);
    await owner.store.loadLeads();
    expect(owner.store.getStatus().leads).toMatchObject([{ scannedBy: rep.id }]);
  });

  it("does not share twice after a lost answer, and drops leads that were deleted meanwhile", async () => {
    const { rep } = await pair();
    await rep.scan(idOf(1));
    after = offline;
    rep.store.share([idOf(1)]);
    await rep.store.drain();
    after = nothing;
    expect(rep.store.getStatus().waiting).toHaveLength(1);
    await rep.store.drain();
    await rep.store.loadLeads();
    expect(rep.store.getStatus()).toMatchObject({ waiting: [], leads: [{ id: idOf(1) }] });

    await rep.scan(idOf(2), false);
    rep.store.share([idOf(2)]);
    await rep.store.drain();
    rep.leads.delete(idOf(2));
    await rep.store.drain();
    expect(rep.store.getStatus().waiting).toEqual([]);
  });
});

describe("a session that has run out", () => {
  it("still notes scans for the team, and sends them after signing in again", async () => {
    const { rep } = await pair();
    const token = (await createSession(rep.id, api.env)).token;
    rep.use(null);
    expect(rep.store.getStatus().isAvailable).toBe(false);
    expect(rep.store.destination()?.name).toBe("Expo");
    await rep.scan(idOf(1));
    rep.store.share([idOf(1)]);
    await rep.store.drain();
    rep.use({ token, userId: rep.id });
    await rep.store.drain();
    expect(rep.store.getStatus().waiting).toEqual([]);
    // Sharing gave the lead a new version, which the sync has to fetch.
    expect(rep.onLeadsChanged).toHaveBeenCalledTimes(1);
  });
});

describe("where scans go", () => {
  it("can be the personal space again after the session has run out", async () => {
    const { rep } = await pair();
    rep.use(null);
    rep.store.select(null);
    expect(rep.store.destination()).toBeNull();
    rep.store.share([idOf(1)]);
    expect(rep.storage.getItem("leadlens.team.v1")).toContain('"outbox":[]');
  });

  it("is personal while the API has teams switched off, and the team again after", async () => {
    const { rep } = await pair();
    api.env.WORKSPACES_ENABLED = "false";
    await rep.store.refresh();
    expect(rep.store.destination()).toBeNull();
    rep.store.share([idOf(1)]);
    requests = [];
    await rep.store.drain();
    expect(requests).toEqual([]);
    api.env.WORKSPACES_ENABLED = "true";
    await rep.store.refresh();
    expect(rep.store.getStatus()).toMatchObject({ active: { name: "Expo" }, waiting: [] });
  });

  it("stays the team when it is chosen again before the list has loaded", async () => {
    const { owner, rep } = await pair();
    before = offline;
    const restarted = rep.open();
    await restarted.refresh();
    restarted.select(teamId(owner));
    expect(restarted.destination()?.name).toBe("Expo");
  });
});

describe("somebody who has just joined", () => {
  it("is known as a member as soon as their leads show", async () => {
    const { owner } = await pair();
    const late = await person("late");
    await owner.store.invite("late@example.com");
    await late.store.refresh();
    await late.store.acceptInvitation(teamId(owner));
    await late.scan(idOf(1));
    late.store.share([idOf(1)]);
    await late.store.drain();
    expect(owner.store.getStatus().workspace?.members.map(({ userId }) => userId)).not.toContain(late.id);
    await owner.store.loadLeads();
    expect(owner.store.getStatus().workspace?.members.map(({ userId }) => userId)).toContain(late.id);
  });
});

describe("two sessions", () => {
  it("of two people on one device keep what each still has to share", async () => {
    const { owner, rep } = await pair();
    await rep.scan(idOf(1), false);
    rep.store.share([idOf(1)]);
    await rep.store.drain();
    rep.use({ token: (await createSession(owner.id, api.env)).token, userId: owner.id });
    await rep.store.refresh();
    rep.store.select(teamId(owner));
    expect(rep.store.getStatus().waiting).toEqual([]);
    rep.use({ token: (await createSession(rep.id, api.env)).token, userId: rep.id });
    expect(rep.store.getStatus()).toMatchObject({ waiting: [idOf(1)], active: { name: "Expo" } });
  });

  it("never show or send what belongs to the other person", async () => {
    const { owner, rep } = await pair();
    await owner.scan(idOf(1), false);
    owner.store.share([idOf(1)]);
    await owner.store.drain();
    let release = nothing;
    after = (request) =>
      request.endsWith("/leads") ? new Promise<void>((resolve) => (release = resolve)) : undefined;
    const slow = owner.store.loadLeads();
    await vi.waitFor(() => expect(release).not.toBe(nothing));
    owner.use({ token: (await createSession(rep.id, api.env)).token, userId: rep.id });
    after = nothing;
    release();
    await slow;
    expect(owner.store.getStatus()).toMatchObject({ leads: null, active: null, waiting: [] });
    requests = [];
    await owner.store.drain();
    expect(requests).toEqual([]);
  });

  it("report a session that the API no longer accepts", async () => {
    const { rep } = await pair();
    rep.use({ token: "old", userId: rep.id });
    await rep.store.refresh();
    expect(rep.onSignedOut).toHaveBeenCalled();
  });
});

describe("another tab", () => {
  it("joining a team while an older list is on its way loses neither the team nor its leads", async () => {
    const { owner } = await pair();
    const late = await person("late");
    await owner.store.invite("late@example.com");
    const tab = late.open();
    let release = nothing;
    after = (request) =>
      request === "GET /workspaces" && release === nothing
        ? new Promise<void>((resolve) => (release = resolve))
        : undefined;
    const slow = late.store.refresh();
    await vi.waitFor(() => expect(release).not.toBe(nothing));
    await tab.acceptInvitation(teamId(owner));
    await late.scan(idOf(1), false);
    tab.share([idOf(1)]);
    release();
    await slow;
    await vi.waitFor(() => expect(late.store.getStatus().workspace?.name).toBe("Expo"));
    expect(late.store.getStatus()).toMatchObject({ lostAccessTo: null, waiting: [idOf(1)] });
  });

  it("switching the workspace does not leave the old leads under the new name", async () => {
    const { owner } = await pair();
    await owner.scan(idOf(1));
    owner.store.share([idOf(1)]);
    await owner.store.drain();
    await owner.store.loadLeads();
    const tab = owner.open();
    await tab.refresh();
    await tab.create(idOf(9), "Second");
    owner.store.storageChanged();
    expect(owner.store.getStatus()).toMatchObject({ active: { name: "Second" }, leads: null });
    await vi.waitFor(() => expect(owner.store.getStatus().workspace?.name).toBe("Second"));
  });
});

describe("merging", () => {
  it("shows the current leads when somebody else was faster", async () => {
    const { owner, rep } = await pair();
    for (const who of [owner, rep]) {
      await who.scan(idOf(1));
      who.store.share([idOf(1)]);
      await who.store.drain();
    }
    await owner.store.loadLeads();
    const [a, b] = owner.store.getStatus().leads!;
    const ref = ({ scannedBy, id, version }: typeof a & {}) => ({ scannedBy: scannedBy!, id, version });
    const { name, phone, email, company, website, notes, status } = a!;
    const merge = { keep: ref(a!), duplicates: [ref(b!)], fields: { name, phone, email, company, website, notes, status } };
    await owner.store.merge(merge);
    expect(owner.store.getStatus().leads).toHaveLength(1);
    await expect(owner.store.merge(merge)).rejects.toThrow("changed in the meantime");
    expect(owner.store.getStatus().leads).toHaveLength(1);
  });
});
