import { describe, expect, it } from "vitest";
import { isCardPlanBlocked, resolvePlansViewState } from "./live-plan";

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
