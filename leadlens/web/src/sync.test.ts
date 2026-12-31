import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { memoryStorage } from "./core/memory-storage";

const user = { id: "asha", email: "asha@example.com", name: "Asha", avatarUrl: null, plan: "free", createdAt: "" };
let page: EventTarget & { visibilityState: string };
let browser: EventTarget;
let requests: string[];

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetModules();
  page = Object.assign(new EventTarget(), { visibilityState: "visible" });
  browser = new EventTarget();
  requests = [];
  vi.stubGlobal("document", page);
  vi.stubGlobal("window", browser);
  vi.stubGlobal("localStorage", memoryStorage());
  vi.stubGlobal("fetch", async (url: string, { method }: RequestInit) => {
    requests.push(`${method} ${new URL(url).pathname}`);
    return Response.json({ items: [], cursor: null, hasMore: false });
  });
  const session = { token: "t", expiresAt: new Date(Date.now() + 86_400_000).toISOString(), user };
  localStorage.setItem("leadlens.session.v1", JSON.stringify(session));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const PASS = ["GET /events", "GET /leads"];

describe("with accounts switched on", () => {
  beforeEach(async () => {
    vi.stubEnv("VITE_SYNC_ENABLED", "true");
    vi.stubEnv("VITE_API_URL", "https://api.example.com");
    vi.stubEnv("VITE_GOOGLE_CLIENT_ID", "1.apps.googleusercontent.com");
    await import("./sync");
    await vi.advanceTimersByTimeAsync(0);
  });

  it("syncs when opened and then every five minutes, only while in view", async () => {
    expect(requests).toEqual(PASS);
    await vi.advanceTimersByTimeAsync(4 * 60_000);
    expect(requests).toEqual(PASS);
    await vi.advanceTimersByTimeAsync(61_000);
    expect(requests).toEqual([...PASS, ...PASS]);
    page.visibilityState = "hidden";
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(requests).toHaveLength(4);
  });

  it("syncs when the app comes back into view and back online", async () => {
    page.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0);
    browser.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(0);
    expect(requests).toHaveLength(6);
  });
});

it("does nothing at all by default, even with a session left behind", async () => {
  const { sync, syncConfig } = await import("./sync");
  const { leadStore } = await import("./leads");
  expect([sync, syncConfig, leadStore.onRemove]).toEqual([null, null, null]);
  browser.dispatchEvent(new Event("online"));
  await vi.advanceTimersByTimeAsync(60 * 60_000);
  expect(requests).toEqual([]);
  expect(vi.getTimerCount()).toBe(0);
});
