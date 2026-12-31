import { describe, expect, it, vi } from "vitest";
import { LeadStore, type NewLead } from "./lead-store";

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
