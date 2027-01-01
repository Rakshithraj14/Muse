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

/** About a minute and a half in all. */
const ACTIVATION_WAITS_MS = [0, 2_000, 3_000, 5_000, 10_000, 20_000, 45_000];

/**
 * Asks until the plan that was paid for is active, as Razorpay tells the API a little after the
 * checkout has closed. `read` gives the plan, or null to stop asking. False if it took too long.
 */
export async function waitForPlan(plan: Plan, read: () => Promise<Plan | null>): Promise<boolean> {
  for (const wait of ACTIVATION_WAITS_MS) {
    await new Promise((resolve) => setTimeout(resolve, wait));
    try {
      const current = await read();
      if (current === plan) return true;
      if (current === null) return false;
    } catch (error) {
      console.warn("The plan could not be checked after the payment.", error);
    }
  }
  return false;
}
