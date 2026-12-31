import type { Plan } from "@leadlens/shared";

export type SubscriptionLoadPhase = "idle" | "loading" | "ready" | "error";

export interface PlansViewState {
  currentPlan: Plan | null;
  isPlanKnown: boolean;
  isLoading: boolean;
  isUnavailable: boolean;
}

/**
 * Only treat the card editor as blocked on the Free plan when the live /subscription
 * endpoint confirms "free". Never rely on the stale cached sign-in session plan.
 */
export function isCardPlanBlocked(livePlan: Plan | null): boolean {
  return livePlan === "free";
}

/**
 * Resolves the displayed plan in PlansPanel without falling back to a stale cached
 * session plan while loading or when /subscription cannot be reached.
 */
export function resolvePlansViewState({
  signedIn,
  subscriptionPlan,
  phase,
}: {
  signedIn: boolean;
  subscriptionPlan: Plan | null;
  phase: SubscriptionLoadPhase;
}): PlansViewState {
  if (!signedIn) {
    return {
      currentPlan: "free",
      isPlanKnown: true,
      isLoading: false,
      isUnavailable: false,
    };
  }
  if (phase === "ready" && subscriptionPlan !== null) {
    return {
      currentPlan: subscriptionPlan,
      isPlanKnown: true,
      isLoading: false,
      isUnavailable: false,
    };
  }
  if (phase === "error") {
    return {
      currentPlan: null,
      isPlanKnown: false,
      isLoading: false,
      isUnavailable: true,
    };
  }
  return {
    currentPlan: null,
    isPlanKnown: false,
    isLoading: true,
    isUnavailable: false,
  };
}
