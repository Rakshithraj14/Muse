import {
  cloneDefaultCriteria,
  DEFAULT_SCORING_CRITERIA,
  normalizePointsTo100,
  totalCriteriaPoints,
} from "@leadlens/shared/scoring";
import { describe, expect, it } from "vitest";
import { memoryStorage } from "./memory-storage";
import { createScoringCriteriaStore, SCORING_STORAGE_KEY } from "./scoring-store";

describe("scoring criteria store (Roadmap #5)", () => {
  it("loads the 6 default criteria summing to 100", () => {
    const store = createScoringCriteriaStore(memoryStorage());
    const config = store.get();
    // Must return a stable snapshot reference for useSyncExternalStore.
    expect(store.get()).toBe(config);
    expect(config.mode).toBe("default");
    expect(config.criteria).toHaveLength(6);
    expect(totalCriteriaPoints(config.criteria)).toBe(100);
    expect(config.criteria.map((c) => c.name)).toEqual([
      "Role & seniority",
      "Company fit",
      "Need / intent",
      "Geography",
      "Contactability",
      "Event relevance",
    ]);
  });

  it("refuses saves whose points do not total 100 or duplicate names", () => {
    const store = createScoringCriteriaStore(memoryStorage());
    const bad = cloneDefaultCriteria();
    bad[0]!.points = 40; // total = 115
    expect(store.set({ criteria: bad, mode: "custom" })).toBe(false);
    expect(store.get().mode).toBe("default");

    const dup = cloneDefaultCriteria();
    dup[1]!.name = "role & seniority";
    expect(store.set({ criteria: dup, mode: "custom" })).toBe(false);
  });

  it("saves valid custom weights, persists across reloads, and resets to defaults", () => {
    const storage = memoryStorage();
    const store = createScoringCriteriaStore(storage);
    const custom = cloneDefaultCriteria();
    custom[0]!.points = 40;
    custom[1]!.points = 10;
    custom[0]!.guidance = "VP or founder only.";

    expect(store.set({ criteria: custom, mode: "custom" })).toBe(true);
    const reloaded = createScoringCriteriaStore(storage);
    expect(reloaded.get().mode).toBe("custom");
    expect(reloaded.get().criteria[0]!.points).toBe(40);
    expect(reloaded.get().criteria[0]!.guidance).toBe("VP or founder only.");

    expect(store.reset()).toBe(true);
    expect(reloaded.get().mode).toBe("default");
    expect(reloaded.get().criteria).toEqual(DEFAULT_SCORING_CRITERIA);
  });

  it("recovers safely from corrupted storage and blocked writes", () => {
    const storage = memoryStorage();
    storage.setItem(SCORING_STORAGE_KEY, "{broken json");
    const store = createScoringCriteriaStore(storage);
    expect(store.get().mode).toBe("default");
    expect(store.get().criteria).toHaveLength(6);

    const blocked: Storage = {
      ...storage,
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
      getItem: () => null,
      removeItem: () => {
        throw new Error("SecurityError");
      },
      clear: () => {},
      key: () => null,
      length: 0,
    };
    const memStore = createScoringCriteriaStore(blocked);
    const custom = cloneDefaultCriteria();
    custom[0]!.points = 30;
    custom[1]!.points = 20;
    expect(memStore.set({ criteria: custom, mode: "custom" })).toBe(false);
    // Still kept in memory for the current session.
    expect(memStore.get().criteria[0]!.points).toBe(30);
  });
});

describe("normalizePointsTo100", () => {
  it("always produces integers summing to exactly 100", () => {
    expect(totalCriteriaPoints(normalizePointsTo100([{ points: 1 }, { points: 1 }, { points: 1 }]))).toBe(100);
    expect(totalCriteriaPoints(normalizePointsTo100([{ points: 0 }, { points: 0 }, { points: 0 }]))).toBe(100);
    expect(
      totalCriteriaPoints(
        normalizePointsTo100([{ points: 33 }, { points: 33 }, { points: 33 }]),
      ),
    ).toBe(100);
  });
});
