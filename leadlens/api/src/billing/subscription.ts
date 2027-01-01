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

/** A paid order that is not refunded, and when the month it bought ends. */
export interface PaidMonth {
  id: string;
  plan: PaidPlan;
  end: string;
}

/** Where the months in `months` end once the payment that led from `saved` to `next` is applied. */
export function monthsAfterPayment(
  saved: SubscriptionState | null,
  next: SubscriptionState,
  bought: PaidPlan,
  months: PaidMonth[],
  now: string,
): PaidMonth[] {
  const state = running(saved, now);
  // Only lower days that wait behind the bought month move. A month bought for that lower plan is added after them.
  if (!state || !next.nextPeriodEnd || bought === next.nextPlan) return [];
  const moved = Date.parse(next.nextPeriodEnd) - Date.parse(state.nextPeriodEnd ?? state.periodEnd);
  return months
    .filter(({ plan, end }) => plan === next.nextPlan && end > now)
    .map((month) => ({ ...month, end: shift(month.end, moved) }));
}

/**
 * Takes back the month of an order that was refunded in full. Later months of the same plan each move up
 * to the end of the one before, so that plan loses its last month; if there is only this one, it ends now.
 * Lower days that wait behind it move forward by as much. `months` holds the refunded order too, and the
 * result has the months that moved.
 */
export function refund(
  saved: SubscriptionState,
  orderId: string,
  months: PaidMonth[],
  now: string,
): { next: SubscriptionState; moved: PaidMonth[] } {
  const state = running(saved, now);
  const refunded = months.find(({ id }) => id === orderId);
  // What still runs after the refunded month is over was paid for by other orders.
  if (!state || !refunded || refunded.end <= now) return { next: saved, moved: [] };

  const open = months.filter(({ end }) => end > now).sort((a, b) => Date.parse(a.end) - Date.parse(b.end));
  const samePlan = open.filter(({ plan }) => plan === refunded.plan);
  const isCurrent = refunded.plan === state.plan;
  const lastEnd = samePlan.at(-1)!.end;
  const newEnd = samePlan.at(-2)?.end ?? (isCurrent ? now : state.periodEnd);
  const removed = Date.parse(newEnd) - Date.parse(lastEnd);

  const moved = samePlan
    .slice(samePlan.indexOf(refunded) + 1)
    .map((month, index, later) => ({ ...month, end: index === 0 ? refunded.end : later[index - 1]!.end }));
  if (isCurrent) {
    for (const month of open) {
      if (month.plan !== refunded.plan) moved.push({ ...month, end: shift(month.end, removed) });
    }
  }

  const periodEnd = isCurrent ? shift(state.periodEnd, removed) : state.periodEnd;
  const nextPeriodEnd = state.nextPeriodEnd && shift(state.nextPeriodEnd, removed);
  const next = { ...state, periodEnd, nextPeriodEnd };
  const nothingFollows = { ...next, nextPlan: null, nextPeriodEnd: null };
  if (nextPeriodEnd && nextPeriodEnd <= periodEnd) return { next: nothingFollows, moved };
  return { next: running(next, now) ?? nothingFollows, moved };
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
