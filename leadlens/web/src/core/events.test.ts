import type { Lead } from "@leadlens/shared";
import { describe, expect, it, vi } from "vitest";
import { checkEvent, dayOf, EventStore, likelyEventId, POSTER_BUDGET, sortEvents } from "./events";
import { memoryStorage } from "./memory-storage";

const expo = { name: " Textile Expo ", date: "2026-12-31", location: "Surat" };

describe("EventStore", () => {
  it("keeps, changes and removes events", () => {
    const storage = memoryStorage();
    const store = new EventStore(storage);
    const event = store.add({ ...expo, poster: "poster" });
    expect(new EventStore(storage).list()).toEqual([event]);
    expect(event).toMatchObject({ name: "Textile Expo", poster: "poster" });

    store.update(event.id, { ...expo, location: "Mumbai" });
    expect(store.list()).toMatchObject([{ id: event.id, createdAt: event.createdAt, name: "Textile Expo", date: expo.date, location: "Mumbai" }]);
    expect(store.list()[0]).not.toHaveProperty("poster");
    store.remove(event.id);
    expect(store.list()).toEqual([]);
    expect(store.update(event.id, expo)).toBeNull();
  });

  it("times changes, and only changes", () => {
    vi.useFakeTimers({ now: new Date("2026-12-31T09:00:00.000Z") });
    try {
      const store = new EventStore(memoryStorage());
      const { id, createdAt, updatedAt } = store.add(expo);
      expect(updatedAt).toBe(createdAt);
      vi.advanceTimersByTime(1000);
      expect(store.update(id, expo)!.updatedAt).toBe(createdAt);
      expect(store.update(id, { ...expo, location: "Mumbai" })!.updatedAt).toBe("2026-12-31T09:00:01.000Z");
    } finally {
      vi.useRealTimers();
    }
  });

  it("dates events from before edits were timed by when they were made", () => {
    const storage = memoryStorage();
    const { updatedAt: _, ...old } = new EventStore(memoryStorage()).add(expo);
    storage.setItem("leadlens.events.v1", JSON.stringify([old]));
    expect(new EventStore(storage).list()[0]!.updatedAt).toBe(old.createdAt);
  });

  it("drops the poster when there is no room for it", () => {
    const store = new EventStore(memoryStorage());
    expect(store.add({ ...expo, poster: "x".repeat(POSTER_BUDGET) }).poster).toBeUndefined();
    expect(store.list()).toHaveLength(1);
  });

  it("reports a refused write and keeps what was there", () => {
    const storage = memoryStorage();
    const store = new EventStore(storage);
    store.add(expo);
    storage.setItem = () => {
      throw new Error("QuotaExceededError");
    };
    expect(() => store.add({ ...expo, poster: "poster" })).toThrow();
    expect(store.list()).toHaveLength(1);
  });
});

describe("checkEvent", () => {
  it("needs a name and a day", () => {
    expect(checkEvent(expo)).toEqual({});
    expect(Object.keys(checkEvent({ name: " ", date: "", location: "" }))).toEqual(["name", "date"]);
  });
});

it("sorts the latest day first", () => {
  const store = new EventStore(memoryStorage());
  store.add({ ...expo, date: "2027-02-01" });
  store.add({ ...expo, date: "2026-11-05" });
  store.add({ ...expo, date: "2027-01-10" });
  expect(sortEvents(store.list()).map(({ date }) => date)).toEqual(["2027-02-01", "2027-01-10", "2026-11-05"]);
});

describe("likelyEventId", () => {
  const now = new Date(2026, 11, 31, 9);
  const event = (id: string, date: string) => ({ ...expo, id, date, createdAt: "", updatedAt: "" });
  const today = event("today", dayOf(now));
  const fair = event("fair", "2026-12-30");
  const savedHoursAgo = (hours: number, eventId: string | null) =>
    [{ eventId, createdAt: new Date(now.getTime() - hours * 3_600_000).toISOString() }] as Lead[];

  it("suggests the event that is today", () => {
    expect(likelyEventId([fair, today], [], now)).toBe("today");
    expect(likelyEventId([fair], [], now)).toBeNull();
  });

  it("prefers the event that is today over yesterday's", () => {
    expect(likelyEventId([today, fair], savedHoursAgo(16, "fair"), now)).toBe("today");
  });

  it("stays with an older event the user chose over today's", () => {
    expect(likelyEventId([today, fair], savedHoursAgo(1, "fair"), now)).toBe("fair");
    // Unless today's was only created after that lead.
    const later = { ...today, createdAt: now.toISOString() };
    expect(likelyEventId([later, fair], savedHoursAgo(1, "fair"), now)).toBe("today");
  });

  it("stays with the one in use when two are today", () => {
    const second = event("second", dayOf(now));
    expect(likelyEventId([second, today], savedHoursAgo(1, "today"), now)).toBe("today");
  });

  it("carries on with the event of the last lead for a day", () => {
    expect(likelyEventId([fair], savedHoursAgo(16, "fair"), now)).toBe("fair");
    expect(likelyEventId([fair], savedHoursAgo(30, "fair"), now)).toBeNull();
    expect(likelyEventId([], savedHoursAgo(1, "deleted"), now)).toBeNull();
  });
});
