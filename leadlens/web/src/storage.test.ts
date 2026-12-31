import { afterEach, describe, expect, it, vi } from "vitest";
import { EMPTY_FIELDS } from "./core/lead-fields";
import { LeadStore } from "./core/lead-store";
import { memoryStorage } from "./core/memory-storage";
import { openStorage } from "./storage";

const refuse = () => {
  throw new DOMException("Access is denied for this document.", "SecurityError");
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("openStorage", () => {
  it("gives the browser's storage when it works", () => {
    const storage = memoryStorage();
    expect(openStorage(() => storage)).toBe(storage);
  });

  it.each([
    ["cannot be opened", refuse],
    ["cannot be read", () => ({ ...memoryStorage(), getItem: refuse })],
    ["is missing", () => undefined as unknown as Storage],
  ])("reads as empty and refuses to save when it %s", (_, open) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const store = new LeadStore(openStorage(open));
    expect(store.list()).toEqual([]);
    expect(store.unreadable()).toBeNull();
    expect(() => store.add({ ...EMPTY_FIELDS, name: "Asha" })).toThrow();
    expect(() => store.clear()).not.toThrow();
  });
});

it("starts the app's stores, theme and install offer while storage is blocked", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  Object.defineProperty(globalThis, "localStorage", { configurable: true, get: refuse });
  vi.stubGlobal("window", { addEventListener: vi.fn() });
  vi.stubGlobal("document", {
    documentElement: { dataset: {} },
    querySelector: () => null,
  });
  try {
    const { leadStore, eventStore } = await import("./leads");
    const { getTheme, setTheme } = await import("./theme");
    const { getEmailClient, setEmailClient } = await import("./email-client");
    const { dismissInstall } = await import("./install");
    vi.stubGlobal("getComputedStyle", () => ({ backgroundColor: "" }));
    expect([leadStore.list(), eventStore.list(), getTheme(), getEmailClient()]).toEqual([[], [], "dark", null]);
    expect(() => setTheme("light")).not.toThrow();
    expect(setEmailClient("outlook")).toBe(false);
    expect(getEmailClient()).toBe("outlook");
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(() => dismissInstall()).not.toThrow();
  } finally {
    Reflect.deleteProperty(globalThis, "localStorage");
  }
});
