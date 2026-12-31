import { describe, expect, it, vi } from "vitest";
import { LeadStore, PHOTO_BUDGET, type NewLead } from "./lead-store";

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    key: (index) => [...data.keys()][index] ?? null,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
    clear: () => data.clear(),
  };
}

const input: NewLead = {
  name: "Priya Sharma",
  phone: "+91 98450 12345",
  email: "priya@zenith.in",
  company: "Zenith",
  website: "",
  notes: "",
};

describe("LeadStore", () => {
  it("keeps leads across instances, newest first", () => {
    const storage = memoryStorage();
    const store = new LeadStore(storage);
    store.add(input);
    store.add({ ...input, name: "Rahul Verma" });

    const names = new LeadStore(storage).list().map((lead) => lead.name);
    expect(names).toEqual(["Rahul Verma", "Priya Sharma"]);
  });

  it("removes one lead and clears all", () => {
    const store = new LeadStore(memoryStorage());
    const first = store.add(input);
    const second = store.add(input);
    store.remove(first.id);
    expect(store.list()).toEqual([second]);
    store.clear();
    expect(store.list()).toEqual([]);
  });

  it("returns a stable list between changes and notifies on change", () => {
    const store = new LeadStore(memoryStorage());
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    store.add(input);
    expect(store.list()).toBe(store.list());
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    store.clear();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("sets unreadable data aside instead of losing it", () => {
    const storage = memoryStorage();
    storage.setItem("leadlens.leads.v1", "{broken");
    const store = new LeadStore(storage);
    expect(store.list()).toEqual([]);
    store.add(input);
    expect(store.list()).toHaveLength(1);
    expect(storage.getItem("leadlens.leads.unreadable")).toBe("{broken");
  });

  it("updates one lead and keeps its photo, id and position", () => {
    const store = new LeadStore(memoryStorage());
    const older = store.add({ ...input, thumbnail: "data:image/jpeg;base64,AA" });
    const newer = store.add(input);
    store.update(older.id, { ...input, name: "Priya S." });
    expect(store.list()[0]).toEqual(newer);
    expect(store.list()[1]).toMatchObject({
      id: older.id,
      name: "Priya S.",
      createdAt: older.createdAt,
      thumbnail: older.thumbnail,
    });
  });

  it("drops the photo once the photo budget is used up", () => {
    const store = new LeadStore(memoryStorage());
    const half = "x".repeat(PHOTO_BUDGET / 2);
    expect(store.add({ ...input, thumbnail: half }).thumbnail).toBe(half);
    expect(store.add({ ...input, thumbnail: half }).thumbnail).toBeUndefined();
    expect(store.list()).toHaveLength(2);
  });

  it("saves the lead without its photo when the browser refuses the larger write", () => {
    const storage = memoryStorage();
    const { setItem } = storage;
    storage.setItem = (key, value) => {
      if (value.length > 1000) throw new Error("QuotaExceededError");
      setItem(key, value);
    };
    const store = new LeadStore(storage);
    expect(store.add({ ...input, thumbnail: "x".repeat(1000) }).thumbnail).toBeUndefined();
    expect(store.list()).toHaveLength(1);
  });

  it("keeps existing leads when a write fails", () => {
    const storage = memoryStorage();
    const store = new LeadStore(storage);
    store.add(input);
    storage.setItem = () => {
      throw new Error("QuotaExceededError");
    };
    expect(() => store.add(input)).toThrow();
    expect(store.list()).toHaveLength(1);
  });
});
