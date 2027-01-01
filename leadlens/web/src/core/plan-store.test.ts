import type { Plan } from "@leadlens/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { memoryStorage } from "./memory-storage";
import { FREE_SCANS, PlanStore } from "./plan-store";
import { ApiClient } from "./sync/api-client";

// The real API on an in-memory database, as in sync/contract.test.ts.
const files = import.meta.glob<any>("../../../api/{test/helpers,src/auth/session}.ts");
const { createApi, idOf } = await files["../../../api/test/helpers.ts"]!();
const { createSession } = await files["../../../api/src/auth/session.ts"]!();

let api: any;
let requests: string[];
/** Runs before the API sees a request; throw to lose the request. */
let before: () => void | Promise<void>;
/** Runs after the API has answered; throw to lose only the answer. */
let after: () => void | Promise<void>;
const offline = () => {
  throw new TypeError("Failed to fetch");
};
const nothing = () => {};

const fakeFetch = (async (url: string, init: RequestInit) => {
  const path = url.replace("https://api.example.com", "");
  requests.push(`${init.method} ${path}`);
  await before();
  const reply = await api.send(init.method, path, { body: init.body, headers: init.headers });
  await after();
  return new Response(JSON.stringify(reply.body), { status: reply.status });
}) as unknown as typeof fetch;

type Session = { token: string; userId: string; plan: Plan; createdAt?: string } | null;

/** A browser. The session can be changed, and `open` starts the app again. */
function device(session: Session = null, storage = memoryStorage()) {
  const state = { session, accountId: session?.userId ?? null, now: null as number | null };
  const open = () =>
    new PlanStore({
      storage,
      api: new ApiClient("https://api.example.com", fakeFetch),
      session: () => state.session,
      accountId: () => state.accountId,
      now: () => state.now ?? Date.now(),
    });
  return {
    storage, state, open, store: open(),
    use(next: Session) {
      state.session = next;
      state.accountId = next?.userId ?? null;
    },
  };
}

async function person(sub: string, plan: Plan = "free", createdAt?: string): Promise<NonNullable<Session>> {
  const { id } = await api.signIn(sub);
  setPlan(id, plan);
  if (createdAt) {
    api.db.sqlite.prepare("UPDATE users SET created_at = ? WHERE id = ?").run(createdAt, id);
  }
  const user = api.db.sqlite.prepare("SELECT created_at FROM users WHERE id = ?").get(id) as { created_at: string };
  return { token: (await createSession(id, api.env)).token, userId: id, plan, createdAt: user.created_at };
}
const setPlan = (id: string, plan: Plan) => api.db.sqlite.prepare("UPDATE users SET plan = ? WHERE id = ?").run(plan, id);
const serverCount = () => api.db.sqlite.prepare("SELECT COUNT(*) AS n FROM ocr_scans").get().n;

async function scan(store: PlanStore, from: number, count: number): Promise<boolean[]> {
  const results = [];
  for (let n = from; n < from + count; n++) results.push(await store.claim(idOf(n)));
  return results;
}

beforeEach(() => {
  api = createApi();
  requests = [];
  before = after = nothing;
  vi.spyOn(console, "warn").mockImplementation(nothing);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("without an account", () => {
  it("reads 10 photos a month, also over a restart, and asks nobody", async () => {
    const { open, store, state } = device();
    state.now = Date.parse("2026-07-31T23:00:00Z");
    expect(await scan(store, 1, 9)).not.toContain(false);
    const restarted = open();
    expect(restarted.getStatus().scans).toMatchObject({ used: 9, limit: FREE_SCANS, resetsAt: "2026-08-01T00:00:00.000Z" });
    expect(await scan(restarted, 10, 2)).toEqual([true, false]);
    expect(restarted.getStatus()).toMatchObject({ plan: "free", hasPaidAccess: false });
    expect(requests).toEqual([]);

    state.now = Date.parse("2026-08-01T00:00:00Z");
    expect(restarted.getStatus().scans.used).toBe(0);
    expect(await restarted.claim(idOf(11))).toBe(true);
  });

  it("reads the same photo again without counting it twice, also with none left", async () => {
    const { store } = device();
    await scan(store, 1, 9);
    expect(await Promise.all([store.claim(idOf(10)), store.claim(idOf(10))])).toEqual([true, true]);
    expect(store.getStatus().scans.used).toBe(10);
    expect(await store.canScan(idOf(10))).toBe(true);
    expect(await store.canScan(idOf(11))).toBe(false);
  });

  it("still counts when the browser refuses to store anything, and never fails", async () => {
    const storage = { ...memoryStorage(), getItem: () => null, setItem: offline };
    const { store } = device(null, storage);
    expect(await scan(store, 1, 11)).toEqual([...Array(10).fill(true), false]);
  });

  it("starts again from damaged data", async () => {
    for (const damaged of ["{", "null", '{"period":"2026-07"}', '{"period":1,"scans":[],"unsent":[],"known":{}}']) {
      const storage = memoryStorage();
      storage.setItem("leadlens.plan.v1", damaged);
      expect(await device(null, storage).store.claim(idOf(1))).toBe(true);
    }
  });
});

describe("with an account", () => {
  it("counts in the API, over all devices", async () => {
    const asha = await person("asha");
    const phone = device(asha).store;
    const laptop = device(asha).store;
    await Promise.all([phone.refresh(), laptop.refresh()]);
    await scan(phone, 1, 9);
    expect(laptop.getStatus().scans.used).toBe(0);
    // The last one goes to whoever is first; the other device hears of it only now.
    expect(await laptop.claim(idOf(50))).toBe(true);
    expect(await phone.claim(idOf(51))).toBe(false);
    expect(phone.getStatus().scans).toMatchObject({ used: 10, limit: 10 });
    expect(await phone.claim(idOf(51))).toBe(false);
    expect(serverCount()).toBe(10);
  });

  it("has no limit on a paid plan, and hears of an upgrade when none are left", async () => {
    const asha = await person("asha");
    const { store } = device(asha);
    await scan(store, 1, 10);
    expect(await store.claim(idOf(11))).toBe(false);
    setPlan(asha.userId, "pro");
    expect(await store.claim(idOf(11))).toBe(true);
    expect(store.getStatus()).toMatchObject({ plan: "pro", hasPaidAccess: true, scans: { limit: null } });
    expect(await scan(store, 12, 5)).not.toContain(false);
    expect(serverCount()).toBe(10);
  });

  it("goes back to the limit once the plan has ended", async () => {
    const asha = await person("asha", "pro");
    const { store } = device(asha);
    await store.refresh();
    setPlan(asha.userId, "free");
    await store.refresh();
    expect(store.getStatus()).toMatchObject({ plan: "free", hasPaidAccess: false, scans: { used: 0, limit: 10 } });
  });

  it("lifts the limit for a member of a team that runs, but not once it is paused", async () => {
    const owner = await person("owner", "team");
    const rep = await person("rep");
    api.env.WORKSPACES_ENABLED = "true";
    const now = new Date().toISOString();
    const add = api.db.sqlite.prepare("INSERT INTO workspace_members (workspace_id, user_id, role, joined_at) VALUES ('w', ?, ?, ?)");
    api.db.sqlite
      .prepare("INSERT INTO workspaces (id, name, owner_id, seat_limit, created_at, updated_at) VALUES ('w', 'Expo', ?, 5, ?, ?)")
      .run(owner.userId, now, now);
    add.run(owner.userId, "owner", now);
    add.run(rep.userId, "member", now);
    const { store } = device(rep);
    await store.refresh();
    expect(store.getStatus()).toMatchObject({ plan: "free", hasPaidAccess: true, scans: { limit: null } });
    setPlan(owner.userId, "free");
    await store.refresh();
    expect(store.getStatus()).toMatchObject({ hasPaidAccess: false, scans: { limit: 10 } });
  });
});

describe("offline", () => {
  it("keeps the limit with what the API said last, and sends the scans once when back", async () => {
    const asha = await person("asha");
    const { store, open } = device(asha);
    await scan(store, 1, 8);
    before = offline;
    expect(await scan(store, 9, 3)).toEqual([true, true, false]);
    const restarted = open();
    expect(restarted.getStatus().scans.used).toBe(10);
    expect(serverCount()).toBe(8);

    before = nothing;
    await Promise.all([restarted.refresh(), restarted.refresh()]);
    expect(serverCount()).toBe(10);
    expect(restarted.getStatus().scans.used).toBe(10);
    requests = [];
    await restarted.refresh();
    expect(requests).toEqual(["GET /entitlements"]);
  });

  it("counts once after a lost answer and after trouble in the API", async () => {
    const { store } = device(await person("asha"));
    after = offline;
    expect(await store.claim(idOf(1))).toBe(true);
    after = nothing;
    api.db.outage = new Error("D1_ERROR: Network connection lost.");
    expect(await store.claim(idOf(2))).toBe(true);
    expect(store.getStatus().scans.used).toBe(2);
    api.db.outage = null;
    await store.refresh();
    expect(serverCount()).toBe(2);
    expect(store.getStatus().scans.used).toBe(2);
  });

  it("preserves the account-anchored reset date across calendar month boundaries", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-31T10:00:00.000Z") });
    const asha = await person("asha-cycle", "free", "2027-01-31T10:00:00.000Z");
    const { store, state } = device(asha);
    state.now = Date.parse("2027-01-31T10:00:00.000Z");
    await store.refresh();
    expect(store.getStatus().scans.resetsAt).toBe("2027-02-28T10:00:00.000Z");

    // Crossing into February keeps the Feb 28 reset date and preserves unsent offline scans.
    await scan(store, 1, 2);
    before = offline;
    expect(await store.claim(idOf(3))).toBe(true);
    state.now = Date.parse("2027-02-02T10:00:00.000Z");
    vi.setSystemTime(new Date("2027-02-02T10:00:00.000Z"));
    expect(store.getStatus().scans).toMatchObject({ used: 3, resetsAt: "2027-02-28T10:00:00.000Z" });
    before = nothing;
    await store.refresh();
    expect(serverCount()).toBe(3);
    expect(store.getStatus().scans).toMatchObject({ used: 3, resetsAt: "2027-02-28T10:00:00.000Z" });

    // Offline past Feb 28 (beyond 7-day cache) still uses createdAt -> Mar 31 (not Mar 1 or Mar 28).
    before = offline;
    state.now = Date.parse("2027-02-28T10:00:00.000Z");
    expect(store.getStatus().scans).toMatchObject({ used: 0, resetsAt: "2027-03-31T10:00:00.000Z" });

    // Within 7-day cache when the cycle rolls over also resets used to 0 and advances to Mar 31.
    // Re-mint the 7-day JWT session token since 25 days have passed since Jan 31.
    before = nothing;
    state.now = Date.parse("2027-02-25T10:00:00.000Z");
    vi.setSystemTime(new Date("2027-02-25T10:00:00.000Z"));
    state.session = { ...asha, token: (await createSession(asha.userId, api.env)).token };
    await store.refresh();
    expect(store.getStatus().scans).toMatchObject({ used: 3, resetsAt: "2027-02-28T10:00:00.000Z" });
    before = offline;
    state.now = Date.parse("2027-02-28T10:00:00.000Z");
    expect(store.getStatus().scans).toMatchObject({ used: 0, resetsAt: "2027-03-31T10:00:00.000Z" });
  });

  it("falls back safely when a cached reset date is invalid", async () => {
    const asha = await person("asha-bad-reset", "free");
    const storage = memoryStorage();
    storage.setItem(
      "leadlens.plan.v1",
      JSON.stringify({
        period: new Date().toISOString().slice(0, 7),
        scans: [],
        unsent: [],
        known: {
          [asha.userId]: {
            entitlements: { plan: "free", hasTeamAccess: false, ocr: { used: 2, limit: 10, resetsAt: "not-a-date" } },
            checkedAt: Date.now(),
          },
        },
      }),
    );
    const { store } = device(asha, storage);
    expect(Number.isFinite(Date.parse(store.getStatus().scans.resetsAt))).toBe(true);
  });

  it("keeps a paid plan for 7 days, then the limit applies until there is an answer", async () => {
    const { store, state } = device(await person("asha", "pro"));
    await store.refresh();
    before = offline;
    state.now = Date.now() + 6 * 86_400_000;
    expect(store.getStatus().scans.limit).toBeNull();
    state.now = Date.now() + 8 * 86_400_000;
    expect(store.getStatus()).toMatchObject({ hasPaidAccess: false, scans: { limit: 10 } });
    before = nothing;
    state.now = null;
    await store.refresh();
    expect(store.getStatus().hasPaidAccess).toBe(true);
  });

  it("trusts the plan from signing in until the first answer", async () => {
    before = offline;
    const { store } = device(await person("asha", "pro"));
    expect(await store.claim(idOf(1))).toBe(true);
    expect(store.getStatus().scans.limit).toBeNull();
  });

  it("goes on after 4 seconds without an answer, and does not wait for the next photo", async () => {
    const { store } = device(await person("asha"));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let release = nothing;
    before = () => new Promise<void>((resolve) => (release = resolve));
    const first = store.claim(idOf(1));
    await vi.advanceTimersByTimeAsync(4_100);
    expect(await first).toBe(true);
    expect(await store.claim(idOf(2))).toBe(true);
    before = nothing;
    release();
    await store.refresh();
    expect(serverCount()).toBe(2);
  });
});

describe("another user", () => {
  it("gets the scans made before signing in, and signing out does not give new ones", async () => {
    const { store, use } = device();
    await scan(store, 1, 10);
    use(await person("asha"));
    store.sessionChanged();
    await store.refresh();
    expect(serverCount()).toBe(10);
    expect(store.getStatus().scans.used).toBe(10);
    use(null);
    store.sessionChanged();
    expect(await store.claim(idOf(11))).toBe(false);
  });

  it("has their own count, and the scans of the last one are not sent for them", async () => {
    const asha = await person("asha");
    const { store, use } = device(asha);
    before = offline;
    await scan(store, 1, 10);
    before = nothing;
    use(await person("bela"));
    store.sessionChanged();
    await store.refresh();
    expect(store.getStatus().scans.used).toBe(0);
    expect(serverCount()).toBe(0);
    use(asha);
    store.sessionChanged();
    await store.refresh();
    expect(store.getStatus().scans.used).toBe(10);
  });

  it("does not get the plan of somebody who signed out while it was asked for", async () => {
    const { store, use } = device(await person("asha", "pro"));
    let release = nothing;
    before = () => new Promise<void>((resolve) => (release = resolve));
    const slow = store.refresh();
    await vi.waitFor(() => expect(release).not.toBe(nothing));
    use(await person("bela"));
    before = nothing;
    release();
    await slow;
    expect(store.getStatus().hasPaidAccess).toBe(false);
  });

  it("keeps the limit when the session runs out by itself", async () => {
    const { store, state } = device(await person("asha"));
    await scan(store, 1, 9);
    state.session = null;
    expect(await scan(store, 10, 2)).toEqual([true, false]);
  });
});

describe("two tabs", () => {
  it("count together", async () => {
    const { store, open } = device();
    const tab = open();
    await scan(store, 1, 5);
    await scan(tab, 6, 5);
    expect(await store.claim(idOf(11))).toBe(false);
  });
});
