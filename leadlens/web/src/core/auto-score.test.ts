import type { AiScoreLead, ScanQuota } from "@leadlens/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AutoScoreVisit } from "./auto-score";
import { EMPTY_FIELDS } from "./lead-fields";
import { LeadStore } from "./lead-store";
import { memoryStorage } from "./memory-storage";
import { ApiError, NetworkError } from "./sync/api-client";

const SCORE = { rating: "hot" as const, points: 82, why: "Strong fit.", pitch: "Book a demo." };
const quotaOf = (used: number, limit = 200): ScanQuota => ({ used, limit, resetsAt: "2027-02-01T00:00:00.000Z" });

let store: LeadStore;
let used: number;
let limit: number;
let signedIn: boolean;
const onQuota = vi.fn();
const request = vi.fn<(id: string) => Promise<AiScoreLead>>();

const visit = () => new AutoScoreVisit({ store, request, isSameSession: () => signedIn, onQuota });
const add = (name: string) => store.add({ ...EMPTY_FIELDS, name }).id;
const pointsOf = (id: string) => store.list().find((lead) => lead.id === id)?.scorePoints;
const answerFor = (id: string): AiScoreLead => ({ id, score: SCORE, profileHash: "hash", quota: quotaOf(++used, limit) });

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  store = new LeadStore(memoryStorage());
  used = 0;
  limit = 200;
  signedIn = true;
  onQuota.mockReset();
  request.mockReset().mockImplementation(async (id) => answerFor(id));
});
afterEach(() => void vi.restoreAllMocks());

describe("AutoScoreVisit", () => {
  it("scores each unscored lead once, by its own id, and never a scored one", async () => {
    const scored = add("Scored");
    store.setScore(scored, { ...SCORE, points: 5, rating: "cold" }, "older-profile");
    const [a, b] = [add("A"), add("B")];
    await visit().run(quotaOf(0));
    await visit().run(quotaOf(2));
    expect(request.mock.calls.map(([id]) => id)).toEqual([b, a]);
    expect([pointsOf(a), pointsOf(b), pointsOf(scored)]).toEqual([82, 82, 5]);
    expect(onQuota).toHaveBeenLastCalledWith(quotaOf(2));
  });

  it("does not send a lead twice from overlapping runs and visits, and saves after leaving", async () => {
    const id = add("A");
    let finish!: () => void;
    request.mockImplementation((lead) => new Promise((resolve) => (finish = () => resolve(answerFor(lead)))));
    const first = visit();
    const running = first.run(quotaOf(0));
    await first.run(quotaOf(0));
    first.stop();
    await visit().run(quotaOf(0));
    expect(request).toHaveBeenCalledTimes(1);
    finish();
    await running;
    expect(pointsOf(id)).toBe(82);
  });

  it("picks up a lead that arrives while it runs", async () => {
    add("A");
    let late = "";
    request.mockImplementationOnce(async (id) => {
      late = add("Late");
      return answerFor(id);
    });
    await visit().run(quotaOf(0));
    expect(pointsOf(late)).toBe(82);
  });

  it.each([
    ["free plan", quotaOf(0, 0)],
    ["used up", quotaOf(200)],
    ["past a lowered limit", quotaOf(9, 3)],
  ])("asks for nothing without quota (%s)", async (_name, quota) => {
    add("A");
    await visit().run(quota);
    expect(request).not.toHaveBeenCalled();
  });

  it("stops when the quota runs out on the way", async () => {
    limit = 2;
    for (const name of ["A", "B", "C"]) add(name);
    await visit().run(quotaOf(0, limit));
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("goes on after a lead the AI cannot score, and retries it only on the next visit", async () => {
    const [a, b] = [add("A"), add("B")];
    request.mockRejectedValueOnce(new ApiError(502, "ai_bad_answer", "Bad."));
    const first = visit();
    await first.run(quotaOf(0));
    await first.run(quotaOf(1));
    expect(request).toHaveBeenCalledTimes(2);
    expect([pointsOf(a), pointsOf(b)]).toEqual([82, null]);
    await visit().run(quotaOf(1));
    expect(pointsOf(b)).toBe(82);
  });

  it("stops when a failure that counted used up the quota", async () => {
    for (const name of ["A", "B"]) add(name);
    request.mockRejectedValueOnce(new ApiError(422, "lead_refused", "No.", null, 0, [], quotaOf(1, 1)));
    await visit().run(quotaOf(0, 1));
    expect(request).toHaveBeenCalledTimes(1);
    expect(onQuota).toHaveBeenLastCalledWith(quotaOf(1, 1));
  });

  it.each([
    ["offline", new NetworkError("No answer.")],
    ["AI down", new ApiError(503, "ai_unavailable", "Down.")],
    ["limit reached elsewhere", new ApiError(402, "scan_limit_reached", "Used.")],
    ["profile gone", new ApiError(422, "profile_required", "No profile.")],
    ["session ended", new ApiError(401, "unauthorized", "Sign in.")],
  ])("gives up for this visit when every lead would fail (%s)", async (_name, error) => {
    for (const name of ["A", "B"]) add(name);
    request.mockRejectedValueOnce(error);
    const first = visit();
    await first.run(quotaOf(0));
    await first.run(quotaOf(0));
    expect(request).toHaveBeenCalledTimes(1);
    await visit().run(quotaOf(0));
    expect(store.list().every((lead) => lead.scorePoints === 82)).toBe(true);
  });

  it("drops the answer after signing out", async () => {
    const id = add("A");
    request.mockImplementationOnce(async (lead) => {
      signedIn = false;
      return answerFor(lead);
    });
    await visit().run(quotaOf(0));
    expect(pointsOf(id)).toBeNull();
    expect(onQuota).not.toHaveBeenCalled();
  });

  it("leaves a lead alone that was deleted or scored elsewhere meanwhile", async () => {
    const [gone, synced] = [add("Gone"), add("Synced")];
    request.mockImplementation(async (id) => {
      if (id === gone) store.remove(gone);
      else store.setScore(synced, { ...SCORE, points: 71 }, "hash");
      return answerFor(id);
    });
    await visit().run(quotaOf(0));
    expect(store.list().map((lead) => lead.scorePoints)).toEqual([71]);
  });

  it("does not throw or spend more scans when storage is full", async () => {
    for (const name of ["A", "B"]) add(name);
    vi.spyOn(store, "setScore").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    await visit().run(quotaOf(0));
    expect(request).toHaveBeenCalledTimes(1);
  });
});
