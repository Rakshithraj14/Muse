import { afterEach, beforeEach, expect, it, vi } from "vitest";

type FakeScript = { src: string; onload: () => void; onerror: () => void; remove: () => void };
let scripts: FakeScript[];
let load: typeof import("./google-sign-in").loadGoogleSignIn;

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  scripts = [];
  vi.stubGlobal("document", {
    createElement: () => ({ remove: vi.fn() }),
    head: { append: (script: FakeScript) => scripts.push(script) },
  });
  ({ loadGoogleSignIn: load } = await import("./google-sign-in"));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("loads the library once", async () => {
  const id = {};
  const both = Promise.all([load(), load()]);
  vi.stubGlobal("google", { accounts: { id } });
  scripts[0]!.onload();
  expect(await both).toEqual([id, id]);
  expect(scripts).toHaveLength(1);
  expect(scripts[0]!.src).toBe("https://accounts.google.com/gsi/client");
});

it.each([
  ["fails", () => scripts[0]!.onerror()],
  ["never answers", () => void vi.advanceTimersByTime(15_000)],
  ["is replaced by a blocker's empty file", () => scripts[0]!.onload()],
])("can be tried again when the request %s", async (_, fail) => {
  const first = expect(load()).rejects.toThrow();
  fail();
  await first;
  expect(scripts[0]!.remove).toHaveBeenCalled();
  const second = load();
  vi.stubGlobal("google", { accounts: { id: {} } });
  scripts[1]!.onload();
  await expect(second).resolves.toBeDefined();
});
