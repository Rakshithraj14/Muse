import { describe, expect, it, vi } from "vitest";
import { LocalList } from "./local-list";
import { memoryStorage } from "./memory-storage";

const KEY = "list";
const ASIDE = "list.unreadable";

class Names extends LocalList<{ id: string }> {
  constructor(storage: Storage) {
    super(storage, { key: KEY, recoveryKey: ASIDE, upgrade: (item) => item });
  }
  add(id: string) {
    this.write([{ id }, ...this.list()]);
  }
}

/** Storage that holds this many characters, counted like browsers do: keys and values. */
function smallStorage(room: number): Storage {
  const storage = memoryStorage();
  const { setItem } = storage;
  storage.setItem = (key, value) => {
    let used = key.length + value.length;
    for (let i = 0; i < storage.length; i++) {
      const other = storage.key(i)!;
      if (other !== key) used += other.length + storage.getItem(other)!.length;
    }
    if (used > room) throw new Error("QuotaExceededError");
    setItem(key, value);
  };
  return storage;
}

describe("unreadable data", () => {
  it("is moved aside once and reported", () => {
    const storage = memoryStorage();
    storage.setItem(KEY, "{broken");
    const names = new Names(storage);
    expect(names.unreadable()).toBe("{broken");
    expect(names.list()).toBe(names.list());
    expect(storage.getItem(KEY)).toBeNull();
    // Reading again, as on the next visit, does not copy it a second time.
    expect(new Names(storage).unreadable()).toBe("{broken");
  });

  it("is moved even when there is no room for two copies", () => {
    const storage = smallStorage(1000);
    storage.setItem(KEY, "x".repeat(900));
    const names = new Names(storage);
    expect(names.list()).toEqual([]);
    expect(storage.getItem(ASIDE)).toHaveLength(900);
    names.add("a");
    expect(names.list()).toEqual([{ id: "a" }]);
  });

  it("stays in place, and nothing is written over it, when it cannot be moved at all", () => {
    // The longer name of the second place is what does not fit.
    const raw = "x".repeat(1000 - KEY.length);
    const storage = smallStorage(1000);
    storage.setItem(KEY, raw);
    const names = new Names(storage);
    expect(names.list()).toEqual([]);
    expect(names.unreadable()).toBe(raw);
    expect(() => names.add("a")).toThrow();
    expect(storage.getItem(KEY)).toBe(raw);

    names.discardUnreadable();
    expect(names.unreadable()).toBeNull();
    names.add("a");
    expect(names.list()).toHaveLength(1);
  });

  it("does not replace what was set aside earlier", () => {
    const storage = memoryStorage();
    storage.setItem(ASIDE, "first");
    storage.setItem(KEY, "second");
    expect(new Names(storage).unreadable()).toBe("first\nsecond");
  });

  it("goes away when discarded, or when everything is deleted", () => {
    const storage = memoryStorage();
    for (const act of ["discardUnreadable", "clear"] as const) {
      storage.setItem(KEY, "{broken");
      const names = new Names(storage);
      const listener = vi.fn();
      names.list();
      names.subscribe(listener);
      names[act]();
      expect(names.unreadable()).toBeNull();
      expect(storage.length).toBe(0);
      expect(listener).toHaveBeenCalled();
    }
  });
});

describe("removals", () => {
  it("tells which items the user removed, but not what sync took out", () => {
    const names = new Names(memoryStorage());
    const removed = vi.fn();
    names.onRemove = removed;
    for (const id of ["a", "b", "c", "d"]) names.add(id);
    names.remove("a");
    names.applySynced((items) => items.filter(({ id }) => id !== "b"));
    names.clear();
    expect(removed.mock.calls).toEqual([[["a"]], [["d", "c"]]]);
  });

  it("does not write when sync changes nothing", () => {
    const names = new Names(memoryStorage());
    names.add("a");
    const listener = vi.fn();
    names.subscribe(listener);
    names.applySynced((items) => items);
    expect(listener).not.toHaveBeenCalled();
  });
});
