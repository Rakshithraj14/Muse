import type { Lead } from "@leadlens/shared";
import { describe, expect, it } from "vitest";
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
    expect(store.list()).toEqual([{ id: event.id, createdAt: event.createdAt, name: "Textile Expo", date: expo.date, location: "Mumbai" }]);
    store.remove(event.id);
    expect(store.list()).toEqual([]);
    expect(store.update(event.id, expo)).toBeNull();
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
  const event = (id: string, date: string) => ({ ...expo, id, date, createdAt: "" });
  const today = event("today", dayOf(now));
  const fair = event("fair", "2026-12-30");
  const savedHoursAgo = (hours: number, eventId: string | null) =>
    [{ eventId, createdAt: new Date(now.getTime() - hours * 3_600_000).toISOString() }] as Lead[];

  it("suggests the event that is today", () => {
    expect(likelyEventId([fair, today], [], now)).toBe("today");
    expect(likelyEventId([fair], [], now)).toBeNull();
  });

  it("carries on with the event of the last lead for a day", () => {
    expect(likelyEventId([today, fair], savedHoursAgo(16, "fair"), now)).toBe("fair");
    expect(likelyEventId([fair], savedHoursAgo(30, "fair"), now)).toBeNull();
    expect(likelyEventId([], savedHoursAgo(1, "deleted"), now)).toBeNull();
  });
});
