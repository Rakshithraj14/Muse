import { afterEach, describe, expect, it, vi } from "vitest";
import { isCardPlanBlocked, resolvePlansViewState, waitForPlan } from "./live-plan";

describe("isCardPlanBlocked", () => {
  it("blocks card editing only when live /subscription confirms free", () => {
    expect(isCardPlanBlocked("free")).toBe(true);
    expect(isCardPlanBlocked("pro")).toBe(false);
    expect(isCardPlanBlocked("team")).toBe(false);
  });

  it("does not block card editing while live plan is loading or unavailable", () => {
    expect(isCardPlanBlocked(null)).toBe(false);
  });
});

describe("resolvePlansViewState", () => {
  it("treats signed-out users as free without waiting for /subscription", () => {
    expect(
      resolvePlansViewState({ signedIn: false, subscriptionPlan: null, phase: "idle" }),
    ).toEqual({
      currentPlan: "free",
      isPlanKnown: true,
      isLoading: false,
      isUnavailable: false,
    });
  });

  it("returns loading state (null plan, never stale free) while /subscription is in flight", () => {
    expect(
      resolvePlansViewState({ signedIn: true, subscriptionPlan: null, phase: "loading" }),
    ).toEqual({
      currentPlan: null,
      isPlanKnown: false,
      isLoading: true,
      isUnavailable: false,
    });
  });

  it("returns the live plan once /subscription resolves", () => {
    for (const plan of ["free", "pro", "team"] as const) {
      expect(
        resolvePlansViewState({ signedIn: true, subscriptionPlan: plan, phase: "ready" }),
      ).toEqual({
        currentPlan: plan,
        isPlanKnown: true,
        isLoading: false,
        isUnavailable: false,
      });
    }
  });

  it("returns unavailable (never stale free) when /subscription fails", () => {
    expect(
      resolvePlansViewState({ signedIn: true, subscriptionPlan: null, phase: "error" }),
    ).toEqual({
      currentPlan: null,
      isPlanKnown: false,
      isLoading: false,
      isUnavailable: true,
    });
  });
});

describe("waitForPlan", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  const run = async (read: () => Promise<"free" | "pro" | null>) => {
    vi.useFakeTimers();
    const done = waitForPlan("pro", read);
    await vi.runAllTimersAsync();
    return done;
  };

  it("goes on until the payment has arrived, also over a lost connection", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const read = vi.fn().mockResolvedValueOnce("free").mockRejectedValueOnce(new Error("offline")).mockResolvedValue("pro");
    expect(await run(read)).toBe(true);
    expect(read).toHaveBeenCalledTimes(3);
  });

  it("gives up if it never arrives, and at once when the user has signed out", async () => {
    const never = vi.fn().mockResolvedValue("free");
    expect(await run(never)).toBe(false);
    expect(never).toHaveBeenCalledTimes(7);
    const signedOut = vi.fn().mockResolvedValue(null);
    expect(await run(signedOut)).toBe(false);
    expect(signedOut).toHaveBeenCalledTimes(1);
  });
});
