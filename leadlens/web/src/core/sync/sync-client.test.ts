import type { Session } from "@leadlens/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { accountCacheKey, getCachedAccount, setAccountCache } from "../account-cache";
import { EventStore } from "../events";
import { EMPTY_FIELDS } from "../lead-fields";
import { LeadStore } from "../lead-store";
import { memoryStorage } from "../memory-storage";
import { ApiClient } from "./api-client";
import { SyncClient } from "./sync-client";

const sessionOf = (name: string): Session => ({
  token: `token-${name}`,
  expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
  user: { id: name, email: `${name}@example.com`, name, avatarUrl: null, plan: "free" as const, createdAt: "" },
});

/** An API that takes every record. Set `reply` to answer differently. */
function setUp(storage = memoryStorage()) {
  let version = 0;
  const saved: Record<string, object> = {};
  const reply = vi.fn(async (method: string, path: string, body: any): Promise<unknown> => {
    if (path === "/auth/google") return sessionOf(body.credential);
    if (method === "GET") return { items: [], cursor: null, hasMore: false };
    const id = body.id ?? path.split("/")[2];
    saved[id] = { ...saved[id], ...body, id, version: ++version, deletedAt: null };
    return saved[id];
  });
  const fetcher = (async (url: string, init: RequestInit) => {
    const answer = await reply(init.method!, new URL(url).pathname, init.body && JSON.parse(String(init.body)));
    return answer instanceof Response ? answer : Response.json(answer);
  }) as typeof fetch;
  const leads = new LeadStore(storage);
  const events = new EventStore(storage);
  const client = new SyncClient({ storage, leads, events, api: new ApiClient("https://api.example.com", fetcher) });
  const sent = () => reply.mock.calls.filter(([method]) => method !== "GET").map(([method, path]) => `${method} ${path}`);
  return { storage, leads, events, client, reply, sent };
}
const asha = { ...EMPTY_FIELDS, name: "Asha" };
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-31T09:00:00.000Z") });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("SyncClient", () => {
  it("sends nothing and stores nothing of its own while signed out", async () => {
    const { client, leads, reply, storage } = setUp();
    const { id } = leads.add(asha);
    leads.remove(id);
    client.syncNow();
    await wait(60_000);
    expect(reply).not.toHaveBeenCalled();
    expect(storage.length).toBe(1);
    expect(client.getStatus()).toMatchObject({ user: null, ownerEmail: null, waiting: 0 });
  });

  it("uploads what is on the device after signing in, then each edit", async () => {
    const { client, leads, sent } = setUp();
    const { id } = leads.add(asha);
    expect(await client.signIn("asha")).toEqual({ kind: "signed-in" });
    await wait(0);
    expect(sent()).toEqual(["POST /auth/google", "POST /leads"]);
    expect(client.getStatus()).toMatchObject({ phase: "idle", waiting: 0, user: { id: "asha" }, lastSyncedAt: Date.now() });
    leads.update(id, { notes: "x" });
    expect(client.getStatus().waiting).toBe(1);
    await wait(1500);
    expect(sent().at(-1)).toBe(`PATCH /leads/${id}`);
    expect(client.getStatus().waiting).toBe(0);
  });

  it("does not blank fields that an answer leaves out", async () => {
    const { client, leads, reply } = setUp();
    const { id } = leads.add(asha);
    await client.signIn("asha");
    await wait(0);
    const accept = reply.getMockImplementation()!;
    reply.mockImplementation(async (method, path, body) =>
      method === "PATCH" ? { id, version: 2, notes: "x" } : accept(method, path, body));
    leads.update(id, { notes: "x" });
    await wait(1500);
    expect(leads.list()).toMatchObject([{ name: "Asha", notes: "x" }]);
    expect(client.getStatus()).toMatchObject({ phase: "failed", waiting: 1 });
  });

  it("asks the user about a lost edit, but never about a lost score", async () => {
    const { client, leads, reply } = setUp();
    const { id } = leads.add(asha);
    const updatedAt = leads.list()[0]!.updatedAt;
    await client.signIn("asha");
    await wait(0);
    const accept = reply.getMockImplementation()!;
    const lose = (phone: string, version: number) =>
      reply.mockImplementation(async (method, path, body) => {
        if (method !== "PATCH") return accept(method, path, body);
        const current = { ...asha, phone, id, version, createdAt: updatedAt, updatedAt, deletedAt: null };
        return Response.json({ error: { code: "conflict", message: "" }, current }, { status: 409 });
      });
    const score = { rating: "hot" as const, points: 82, why: "Fit.", pitch: "Call." };

    lose("111", 5);
    leads.setScore(id, score, "hash");
    expect(leads.list()[0]!.updatedAt).toBe(updatedAt);
    await wait(1500);
    expect(client.getStatus()).toMatchObject({ conflicts: [], waiting: 0 });
    expect(leads.list()).toMatchObject([{ phone: "111", scorePoints: null }]);

    lose("222", 6);
    leads.setScore(id, score, "hash");
    leads.update(id, { notes: "mine" });
    await wait(1500);
    expect(client.getStatus().conflicts).toMatchObject([{ kind: "changed", mine: { notes: "mine" } }]);
    expect(Object.keys((client.getStatus().conflicts[0] as { mine: object }).mine)).toEqual(["notes"]);
  });

  it("does not react to its own writes", async () => {
    const { client, reply } = setUp();
    reply.mockImplementation(async (_method, path, body) => {
      if (path === "/auth/google") return sessionOf(body.credential);
      const items = path === "/leads"
        ? [{ ...asha, id: "a", version: 1, createdAt: "", updatedAt: "", deletedAt: null }]
        : [];
      return { items, cursor: items.length ? "1.a" : null, hasMore: false };
    });
    await client.signIn("asha");
    await wait(60_000);
    expect(reply.mock.calls.filter(([, path]) => path === "/leads")).toHaveLength(1);
  });

  it("keeps the same status object until something changes", async () => {
    const { client, leads } = setUp();
    await client.signIn("asha");
    await wait(0);
    const status = client.getStatus();
    expect(client.getStatus()).toBe(status);
    leads.add(asha);
    expect(client.getStatus()).not.toBe(status);
  });

  it("stays signed in after a reload and signs out when the session runs out", async () => {
    const { client, storage, leads } = setUp();
    await client.signIn("asha");
    await wait(0);
    const reloaded = setUp(storage);
    expect(reloaded.client.getStatus().user?.id).toBe("asha");
    await wait(8 * 86_400_000);
    leads.add(asha);
    await wait(60_000);
    reloaded.client.syncNow();
    expect(reloaded.client.getStatus()).toMatchObject({ user: null, hasLapsed: true, ownerEmail: "asha@example.com", waiting: 1 });
    expect(leads.list()).toHaveLength(1);
  });

  it("signs out even when the storage is full", async () => {
    const { client, storage } = setUp();
    await client.signIn("asha");
    await wait(0);
    storage.setItem = () => {
      throw new Error("QuotaExceededError");
    };
    client.signOut();
    expect(client.getStatus().user).toBeNull();
  });

  it("keeps the leads after signing out, and stops sending", async () => {
    const { client, leads, sent } = setUp();
    leads.add(asha);
    await client.signIn("asha");
    await wait(0);
    client.signOut();
    leads.add(asha);
    await wait(60_000);
    expect(leads.list()).toHaveLength(2);
    expect(sent()).toHaveLength(2);
  });

  it("notices the end of a session while the app stays open, but not a sign-out", async () => {
    const { client } = setUp();
    await client.signIn("asha");
    await wait(0);
    expect(client.getStatus().hasLapsed).toBe(false);
    const listener = vi.fn();
    client.subscribe(listener);
    await wait(8 * 86_400_000);
    client.syncNow();
    expect(listener).toHaveBeenCalled();
    expect(client.getStatus().hasLapsed).toBe(true);
    await client.signIn("asha");
    expect(client.getStatus().hasLapsed).toBe(false);
    client.signOut();
    expect(client.getStatus().hasLapsed).toBe(false);
  });

  it("keeps open questions when changing the account", async () => {
    const { client, leads, reply } = setUp();
    const { id } = leads.add(asha);
    await client.signIn("asha");
    await wait(0);
    const accept = reply.getMockImplementation()!;
    reply.mockImplementation(async (method, path, body) =>
      method === "PATCH" ? Response.json({ error: { code: "deleted", message: "" } }, { status: 410 }) : accept(method, path, body));
    leads.update(id, { notes: "only copy" });
    await wait(1500);
    expect(leads.list()).toEqual([]);
    client.signOut();
    const result = await client.signIn("bela");
    if (result.kind === "other-account") result.accept();
    await wait(0);
    client.resolve(client.getStatus().conflicts[0]!, true);
    expect(leads.list()).toMatchObject([{ notes: "only copy" }]);
  });

  it("asks before adding the leads of one account to another", async () => {
    const { client, leads, sent } = setUp();
    leads.add(asha);
    await client.signIn("asha");
    await wait(0);
    client.signOut();
    const result = await client.signIn("bela");
    await wait(60_000);
    expect(result).toMatchObject({ kind: "other-account", ownerEmail: "asha@example.com", email: "bela@example.com" });
    expect(client.getStatus().user).toBeNull();
    expect(sent().filter((request) => request === "POST /leads")).toHaveLength(1);

    if (result.kind === "other-account") expect(result.accept()).toEqual({ kind: "signed-in" });
    await wait(0);
    expect(client.getStatus()).toMatchObject({ user: { id: "bela" }, ownerEmail: "bela@example.com" });
    expect(sent().filter((request) => request === "POST /leads")).toHaveLength(2);
  });

  it("explains a refused, an unreachable and an unstorable sign-in", async () => {
    const { client, reply, storage } = setUp();
    const error = (status: number) =>
      Response.json({ error: { code: "x", message: "This Google account has no verified email." } }, { status });
    reply.mockResolvedValueOnce(error(403));
    expect(await client.signIn("asha")).toMatchObject({ message: "This Google account has no verified email." });
    reply.mockResolvedValueOnce(error(500));
    expect(await client.signIn("asha")).toMatchObject({ message: expect.stringContaining("could not be reached") });
    reply.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    expect(await client.signIn("asha")).toMatchObject({ message: expect.stringContaining("could not be reached") });
    storage.setItem = () => {
      throw new Error("QuotaExceededError");
    };
    expect(await client.signIn("asha")).toMatchObject({ kind: "failed", message: expect.stringContaining("storage") });
    expect(client.getStatus().user).toBeNull();
  });

  it("reports being offline and catches up when told to", async () => {
    const { client, leads, reply } = setUp();
    await client.signIn("asha");
    await wait(0);
    reply.mockRejectedValue(new TypeError("Failed to fetch"));
    leads.add(asha);
    await wait(1500);
    expect(client.getStatus()).toMatchObject({ phase: "offline", waiting: 1 });
    reply.mockImplementation(async (method, _path, body) =>
      method === "GET" ? { items: [], cursor: null, hasMore: false } : { ...body, version: 1, deletedAt: null });
    client.syncNow();
    await wait(0);
    expect(client.getStatus()).toMatchObject({ phase: "idle", waiting: 0 });
  });

  it("clears cached account data on sign-out and cross-tab session clear", async () => {
    const { client, storage } = setUp();
    await client.signIn("asha");
    await wait(0);
    const key = accountCacheKey("asha", client.getToken());
    setAccountCache(key, "subscription", {
      plan: "pro",
      status: "active",
      periodEnd: null,
      nextPlan: null,
      nextPeriodEnd: null,
    });
    expect(getCachedAccount(key, "subscription")?.plan).toBe("pro");

    client.signOut();
    expect(getCachedAccount(key, "subscription")).toBeUndefined();

    await client.signIn("asha");
    await wait(0);
    const renewedKey = accountCacheKey("asha", client.getToken());
    setAccountCache(renewedKey, "subscription", {
      plan: "team",
      status: "active",
      periodEnd: null,
      nextPlan: null,
      nextPeriodEnd: null,
    });
    storage.removeItem("leadlens.session.v1");
    client.storageChanged();
    expect(getCachedAccount(renewedKey, "subscription")).toBeUndefined();
  });

  it("stops for one server error only at the record that causes it", async () => {
    const { client, leads, reply } = setUp();
    leads.add({ ...asha, name: "Poison" });
    leads.add({ ...asha, name: "Fine" });
    const accept = reply.getMockImplementation()!;
    reply.mockImplementation(async (method, path, body) =>
      body?.name === "Poison" ? new Response("oops", { status: 500 }) : accept(method, path, body));
    await client.signIn("asha");
    await wait(0);
    expect(client.getStatus()).toMatchObject({ phase: "server-trouble", waiting: 1 });
  });
});
