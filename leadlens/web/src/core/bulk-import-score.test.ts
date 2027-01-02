import type { AiScoreLead, Lead, ScanQuota } from "@leadlens/shared";
import { describe, expect, it, vi } from "vitest";
import { markLeadScoringInFlight, unmarkLeadScoringInFlight } from "./auto-score";
import { scoreImportedLeads } from "./bulk-import-score";
import { EMPTY_FIELDS } from "./lead-fields";
import { LeadStore } from "./lead-store";
import { memoryStorage } from "./memory-storage";
import { ApiError } from "./sync/api-client";

const quotaOf = (used: number, limit = 10): ScanQuota => ({
  used,
  limit,
  resetsAt: "2027-02-01T00:00:00.000Z",
});

function setup(names: string[]) {
  const store = new LeadStore(memoryStorage());
  const leads: Lead[] = names.map((name) =>
    store.add({ ...EMPTY_FIELDS, name, email: `${name.toLowerCase()}@example.com` }),
  );
  return { store, leads };
}

const makeAnswer = (id: string, rating: "hot" | "warm" | "cold", used: number, limit = 10): AiScoreLead => ({
  id,
  score: { rating, points: rating === "hot" ? 88 : rating === "warm" ? 55 : 22, why: "Fit", pitch: "Reach out" },
  profileHash: "hash",
  quota: quotaOf(used, limit),
});

describe("scoreImportedLeads", () => {
  it("scores imported leads, tracks ratings, and updates quota", async () => {
    const { store, leads } = setup(["Asha", "Ravi", "Meera"]);
    const onQuota = vi.fn();
    let used = 0;
    const ratings = ["hot", "warm", "cold"] as const;

    const result = await scoreImportedLeads({
      store,
      leads,
      quota: quotaOf(0, 10),
      request: async (id) => makeAnswer(id, ratings[used]!, ++used, 10),
      isSameSession: () => true,
      shouldStop: () => false,
      onProgress: () => {},
      onQuota,
    });

    expect(result).toMatchObject({ total: 3, scored: 3, failed: 0, skipped: 0, hot: 1, warm: 1, cold: 1, done: true });
    expect(onQuota).toHaveBeenLastCalledWith(quotaOf(3, 10));
    expect(store.list().every((lead) => lead.scoreRating !== null)).toBe(true);
  });

  it("enforces free plan limit (0) and caps batches to remaining quota", async () => {
    const { store, leads } = setup(["A", "B", "C", "D"]);
    const freeReq = vi.fn();
    const freeResult = await scoreImportedLeads({
      store,
      leads,
      quota: quotaOf(0, 0),
      request: freeReq,
      isSameSession: () => true,
      shouldStop: () => false,
      onProgress: () => {},
      onQuota: () => {},
    });
    expect(freeReq).not.toHaveBeenCalled();
    expect(freeResult.message).toMatch(/paid plan/i);

    let used = 8;
    const cappedResult = await scoreImportedLeads({
      store,
      leads,
      quota: quotaOf(8, 10),
      request: async (id) => makeAnswer(id, "hot", ++used, 10),
      isSameSession: () => true,
      shouldStop: () => false,
      onProgress: () => {},
      onQuota: () => {},
    });
    expect(cappedResult).toMatchObject({ total: 4, scored: 2, skipped: 2, done: true });
  });

  it("skips a single bad AI answer and stops on service outage or quota exhaustion", async () => {
    const { store, leads } = setup(["One", "Two", "Three"]);
    let calls = 0;
    const result = await scoreImportedLeads({
      store,
      leads,
      quota: quotaOf(0, 10),
      request: async (id) => {
        calls++;
        if (calls === 1) throw new ApiError(502, "ai_bad_answer", "Bad JSON");
        if (calls === 2) return makeAnswer(id, "warm", 1, 10);
        throw new ApiError(503, "ai_unavailable", "Down");
      },
      isSameSession: () => true,
      shouldStop: () => false,
      onProgress: () => {},
      onQuota: () => {},
    });
    expect(result).toMatchObject({ scored: 1, failed: 2, stopped: true, warm: 1 });
    expect(result.message).toMatch(/could not be reached/i);
  });

  it("takes the quota from a failure that counted", async () => {
    const { store, leads } = setup(["One", "Two"]);
    const onQuota = vi.fn();
    const request = vi.fn(async () => {
      throw new ApiError(422, "lead_refused", "No.", null, 0, [], quotaOf(1, 1));
    });
    const result = await scoreImportedLeads({
      store,
      leads,
      quota: quotaOf(0, 1),
      request,
      isSameSession: () => true,
      shouldStop: () => false,
      onProgress: () => {},
      onQuota,
    });
    expect(request).toHaveBeenCalledTimes(1);
    expect(onQuota).toHaveBeenCalledWith(quotaOf(1, 1));
    expect(result).toMatchObject({ failed: 1, quota: { used: 1 }, message: "Monthly AI limit reached." });
  });

  it("stops cleanly when storage throws while saving scores", async () => {
    const { store, leads } = setup(["One", "Two"]);
    vi.spyOn(store, "setScore").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    const req = vi.fn(async (id: string) => makeAnswer(id, "hot", 1, 10));
    const result = await scoreImportedLeads({
      store,
      leads,
      quota: quotaOf(0, 10),
      request: req,
      isSameSession: () => true,
      shouldStop: () => false,
      onProgress: () => {},
      onQuota: () => {},
    });
    expect(req).toHaveBeenCalledTimes(1);
    expect(result.stopped).toBe(true);
    expect(result.message).toMatch(/storage is full/i);
  });

  it("skips leads already being scored by AutoScoreVisit and honors stop flag", async () => {
    const { store, leads } = setup(["Locked", "First", "Second"]);
    markLeadScoringInFlight(leads[0]!.id);
    let stop = false;
    const req = vi.fn(async (id: string) => {
      stop = true;
      return makeAnswer(id, "hot", 1, 10);
    });
    try {
      const result = await scoreImportedLeads({
        store,
        leads,
        quota: quotaOf(0, 10),
        request: req,
        isSameSession: () => true,
        shouldStop: () => stop,
        onProgress: () => {},
        onQuota: () => {},
      });
      expect(req).toHaveBeenCalledTimes(1);
      expect(req).toHaveBeenCalledWith(leads[1]!.id, expect.any(Object));
      expect(result.stopped).toBe(true);
    } finally {
      unmarkLeadScoringInFlight(leads[0]!.id);
    }
  });
});
