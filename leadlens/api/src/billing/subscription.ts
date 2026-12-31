import type { PaidPlan } from "@leadlens/shared";
import { HttpError } from "../http";

/**
 * The rules of a subscription, without a database. Each payment buys one month; nothing is
 * charged by itself. All functions take the current state and return the next one.
 *
 *   free --pay--> active --cancel--> canceling --end--> expired
 *                   ^  <--resume/pay--  |                  |
 *                   +------------------- pay --------------+
 *
 * A higher plan starts at once, a lower one when the paid period ends.
 */
export interface SubscriptionState {
  plan: PaidPlan;
  periodEnd: string;
  cancelAtEnd: boolean;
  /** What follows this period; paid for only if `nextPeriodEnd` is set. */
  nextPlan: PaidPlan | null;
  nextPeriodEnd: string | null;
}

/** A renewal can be paid this long before the period ends. */
const RENEWAL_DAYS = 7;
const DAY_MS = 86_400_000;
const RANK: Record<PaidPlan, number> = { pro: 1, team: 2 };

/** Moves on to the following paid period, if there is one. Null when nothing is running. */
export function running(state: SubscriptionState | null, now: string): SubscriptionState | null {
  if (!state) return null;
  if (state.periodEnd > now) return state;
  if (state.nextPlan && state.nextPeriodEnd && state.nextPeriodEnd > now) {
    return {
      plan: state.nextPlan,
      periodEnd: state.nextPeriodEnd,
      cancelAtEnd: state.cancelAtEnd,
      nextPlan: null,
      nextPeriodEnd: null,
    };
  }
  return null;
}

/** Throws unless this plan can be bought now. Payments themselves are always applied. */
export function checkPurchase(saved: SubscriptionState | null, plan: PaidPlan, now: string): void {
  const state = running(saved, now);
  if (!state || RANK[plan] > RANK[state.plan]) return;
  if (plan !== state.plan && plan !== state.nextPlan) {
    throw refused("downgrade_first", "Switch to the lower plan first. It starts when your current period ends.");
  }
  if (plan !== state.plan && state.nextPeriodEnd) {
    throw refused("already_renewed", "The next period is already paid.");
  }
  if (Date.parse(state.periodEnd) - Date.parse(now) > RENEWAL_DAYS * DAY_MS) {
    throw refused("renewal_too_early", `You can renew during the last ${RENEWAL_DAYS} days of the period.`);
  }
}

/** Never refuses and never takes paid time away, whatever changed since the order was made. */
export function pay(saved: SubscriptionState | null, plan: PaidPlan, now: string): SubscriptionState {
  const state = running(saved, now);
  if (!state) {
    return { plan, periodEnd: addMonth(now), cancelAtEnd: false, nextPlan: null, nextPeriodEnd: null };
  }
  if (RANK[plan] > RANK[state.plan]) {
    // The days left on the lower plan, and any month paid after them, follow this one.
    const periodEnd = addMonth(now);
    const left = Date.parse(state.nextPeriodEnd ?? state.periodEnd) - Date.parse(now);
    return { plan, periodEnd, cancelAtEnd: false, nextPlan: state.plan, nextPeriodEnd: shift(periodEnd, left) };
  }
  if (plan === state.plan) {
    const periodEnd = addMonth(state.periodEnd);
    const added = Date.parse(periodEnd) - Date.parse(state.periodEnd);
    const nextPeriodEnd = state.nextPeriodEnd && shift(state.nextPeriodEnd, added);
    return { ...state, periodEnd, nextPeriodEnd, cancelAtEnd: false };
  }
  return {
    ...state,
    cancelAtEnd: false,
    nextPlan: plan,
    nextPeriodEnd: addMonth(state.nextPeriodEnd ?? state.periodEnd),
  };
}

export function downgrade(saved: SubscriptionState | null, plan: PaidPlan, now: string): SubscriptionState {
  const state = needRunning(saved, now);
  if (RANK[plan] >= RANK[state.plan]) {
    throw refused("not_a_downgrade", "This is not a lower plan than the current one.");
  }
  return { ...state, cancelAtEnd: false, nextPlan: plan };
}

/** Paid time stays usable to its end. */
export function cancel(saved: SubscriptionState | null, now: string): SubscriptionState {
  return { ...needRunning(saved, now), cancelAtEnd: true };
}

/** Takes back a cancellation or a downgrade that is not paid for yet. */
export function resume(saved: SubscriptionState | null, now: string): SubscriptionState {
  const state = needRunning(saved, now);
  return { ...state, cancelAtEnd: false, nextPlan: state.nextPeriodEnd ? state.nextPlan : null };
}

function needRunning(saved: SubscriptionState | null, now: string): SubscriptionState {
  const state = running(saved, now);
  if (!state) throw refused("no_subscription", "There is no running subscription.");
  return state;
}

function refused(code: string, message: string): HttpError {
  return new HttpError(409, code, message);
}

function shift(time: string, ms: number): string {
  return new Date(Date.parse(time) + ms).toISOString();
}

/** The same day next month, or its last day: 31 January becomes 28 or 29 February. */
export function addMonth(time: string): string {
  const date = new Date(time);
  const day = date.getUTCDate();
  date.setUTCMonth(date.getUTCMonth() + 1);
  if (date.getUTCDate() !== day) date.setUTCDate(0);
  return date.toISOString();
}
