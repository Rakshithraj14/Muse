import type { PaidPlan, Plan, SubscriptionInfo } from "@leadlens/shared";
import { HttpError } from "../http";
import { planAt } from "./entitlement";
import type { Payment, Refund } from "./razorpay";
import { monthsAfterPayment, pay, type PaidMonth, refund, running, type SubscriptionState } from "./subscription";

/** Writes that lost to another one are decided again on the newer state, at most this often. */
const MAX_ATTEMPTS = 5;

interface SubscriptionRow {
  plan: PaidPlan;
  period_end: string;
  cancel_at_end: number;
  next_plan: PaidPlan | null;
  next_period_end: string | null;
  version: number;
}

interface OrderRow {
  id: string;
  user_id: string;
  plan: PaidPlan;
  amount_paise: number;
  currency: string;
  status: "created" | "paid";
  payment_id: string | null;
  /** Set when the order is paid, and moved whenever a payment or refund moves the month it bought. */
  month_end: string | null;
  refunded_at: string | null;
}

export async function findSubscription(
  db: D1Database,
  userId: string,
): Promise<{ state: SubscriptionState | null; version: number }> {
  const row = await db
    .prepare("SELECT * FROM subscriptions WHERE user_id = ?1")
    .bind(userId)
    .first<SubscriptionRow>();
  if (!row) return { state: null, version: 0 };
  const state = {
    plan: row.plan,
    periodEnd: row.period_end,
    cancelAtEnd: row.cancel_at_end === 1,
    nextPlan: row.next_plan,
    nextPeriodEnd: row.next_period_end,
  };
  return { state, version: row.version };
}

export async function describeSubscription(db: D1Database, userId: string): Promise<SubscriptionInfo> {
  const now = new Date().toISOString();
  const { state: saved } = await findSubscription(db, userId);
  const row = await db.prepare(`SELECT ${planAt("?2")} AS plan`).bind(userId, now).first<{ plan: Plan }>();
  const state = running(saved, now);
  return {
    plan: row!.plan,
    status: state ? (state.cancelAtEnd ? "canceling" : "active") : saved ? "expired" : "none",
    periodEnd: state?.periodEnd ?? null,
    nextPlan: state?.nextPlan ?? null,
    nextPeriodEnd: state?.nextPeriodEnd ?? null,
  };
}

/** For changes the user makes, which need no payment. */
export async function changeSubscription(
  db: D1Database,
  userId: string,
  change: (state: SubscriptionState | null, now: string) => SubscriptionState,
): Promise<void> {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const now = new Date().toISOString();
    const { state, version } = await findSubscription(db, userId);
    const next = change(state, now);
    const saved = await write(db, { userId, next, version, now, orderId: null }).first();
    if (saved) return;
  }
  throw busy();
}

export async function saveOrder(
  db: D1Database,
  order: { id: string; userId: string; plan: PaidPlan; amountPaise: number; currency: string },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO payment_orders (id, user_id, plan, amount_paise, currency, status, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, 'created', ?6)`,
    )
    .bind(order.id, order.userId, order.plan, order.amountPaise, order.currency, new Date().toISOString())
    .run();
}

/**
 * Gives the user what they paid for, exactly once per order: Razorpay sends the same payment
 * several times, also at the same moment. The order and the subscription change together.
 */
export async function applyPayment(db: D1Database, payment: Payment): Promise<void> {
  const about = `Payment ${payment.id} for order ${payment.order_id}`;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const order = await db
      .prepare("SELECT * FROM payment_orders WHERE id = ?1")
      .bind(payment.order_id ?? "")
      .first<OrderRow>();
    // Sending these again would not help, so they are only logged, for somebody to look into.
    if (!order) return console.error(`${about} is not applied: the order is unknown.`);
    if (order.status === "paid") {
      if (order.payment_id !== payment.id) {
        if (payment.status !== "captured") return console.error(`${about} is not saved: it is ${payment.status}.`);
        await saveExtraPayment(db, order, payment);
        console.error(
          `${about} is an extra payment of ${payment.amount} ${payment.currency}: the order relies on ` +
            `${order.payment_id}${order.refunded_at ? ", and its month was already taken back" : ""}. Please review.`,
        );
      }
      return settleRefunds(db, order.id);
    }
    if (payment.status !== "captured") return console.error(`${about} is not applied: it is ${payment.status}.`);
    if (payment.amount !== order.amount_paise || payment.currency !== order.currency) {
      return console.error(`${about} is not applied: ${payment.amount} ${payment.currency} is not the price.`);
    }

    const now = new Date().toISOString();
    const { state, version } = await findSubscription(db, order.user_id);
    const next = pay(state, order.plan, now);
    const moved = monthsAfterPayment(state, next, order.plan, await findMonths(db, order.user_id), now);
    const [, , paid] = await db.batch([
      moveMonths(db, { userId: order.user_id, months: moved, version, orderId: order.id }),
      write(db, { userId: order.user_id, next, version, now, orderId: order.id }),
      db
        .prepare(
          `UPDATE payment_orders SET status = 'paid', payment_id = ?2, paid_at = ?3, month_end = ?4
           WHERE id = ?1 AND status = 'created' AND EXISTS (
             SELECT 1 FROM subscriptions WHERE user_id = payment_orders.user_id AND last_order_id = ?1)
           RETURNING id`,
        )
        .bind(order.id, payment.id, now, next.plan === order.plan ? next.periodEnd : next.nextPeriodEnd),
    ]);
    // The refund may have been reported before the payment.
    if (paid!.results.length > 0) return settleRefunds(db, order.id);
  }
  throw busy();
}

/**
 * Saves a payment for an order that is paid already, once, however often it is reported. The plan stays as
 * it is, but the version moves: a refund that is being settled without this payment has to decide again.
 */
async function saveExtraPayment(db: D1Database, order: OrderRow, payment: Payment): Promise<void> {
  await db.batch([
    db
      .prepare(
        `UPDATE subscriptions SET version = version + 1
         WHERE user_id = ?1 AND NOT EXISTS (SELECT 1 FROM extra_payments WHERE payment_id = ?2)`,
      )
      .bind(order.user_id, payment.id),
    db
      .prepare(
        `INSERT INTO extra_payments (payment_id, order_id, amount_paise, currency, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT (payment_id) DO NOTHING`,
      )
      .bind(payment.id, order.id, payment.amount, payment.currency, new Date().toISOString()),
  ]);
}

/** Saves a refund once, however often it is reported, and takes the month back if it was the last part. */
export async function applyRefund(db: D1Database, { id, payment_id, amount, currency, status }: Refund): Promise<void> {
  const about = `Refund ${id} of ${amount} ${currency} for payment ${payment_id}`;
  if (status !== "processed") return console.error(`${about} is not applied: it is ${status}.`);
  await db
    .prepare(
      `INSERT INTO refunds (id, payment_id, amount_paise, currency, created_at) VALUES (?1, ?2, ?3, ?4, ?5)
       ON CONFLICT (id) DO NOTHING`,
    )
    .bind(id, payment_id, amount, currency, new Date().toISOString())
    .run();
  const order = await db
    .prepare(
      `SELECT id FROM payment_orders WHERE status = 'paid'
         AND (payment_id = ?1 OR id IN (SELECT order_id FROM extra_payments WHERE payment_id = ?1))`,
    )
    .bind(payment_id)
    .first<{ id: string }>();
  if (!order) return console.error(`${about} changes no plan: no paid order has this payment.`);
  // Also when the refund was saved before: the last attempt may have failed right after that.
  await settleRefunds(db, order.id);
}

/**
 * Once the payment an order relies on is refunded in full, the order relies on another one that was kept.
 * If what was kept is less than the price, this takes back what the order bought.
 */
async function settleRefunds(db: D1Database, orderId: string): Promise<void> {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const order = await db
      .prepare(
        `SELECT *, (SELECT COALESCE(SUM(amount_paise), 0) FROM refunds
           WHERE payment_id = payment_orders.payment_id AND currency = payment_orders.currency) AS refunded_paise
         FROM payment_orders WHERE id = ?1 AND status = 'paid'`,
      )
      .bind(orderId)
      .first<OrderRow & { refunded_paise: number }>();
    if (!order || order.refunded_at) return;
    if (order.refunded_paise < order.amount_paise) {
      if (order.refunded_paise > 0) {
        console.warn(
          `Order ${order.id} keeps its month: ${order.refunded_paise} of ${order.amount_paise} is refunded. Please review.`,
        );
      }
      return;
    }

    const now = new Date().toISOString();
    const { state, version } = await findSubscription(db, order.user_id);
    const kept = await findKeptPayments(db, order);
    if (kept.reduce((sum, { kept_paise }) => sum + kept_paise, 0) >= order.amount_paise) {
      const successor = kept[0]!.payment_id;
      if (!(await relyOn(db, order, successor))) continue;
      return console.warn(`Order ${order.id} keeps its month: ${order.payment_id} is refunded, but ${successor} is not.`);
    }
    if (!order.month_end) {
      return console.error(`Order ${order.id} is refunded in full but has no month end, so its plan is unchanged. Please review.`);
    }
    if (!state) continue;
    const { next, moved } = refund(state, order.id, await findMonths(db, order.user_id), now);
    // Both or neither: each statement needs the version that was read.
    const [settled] = await db.batch([
      db
        .prepare(
          `UPDATE payment_orders SET refunded_at = ?2 WHERE id = ?1 AND refunded_at IS NULL AND EXISTS (
             SELECT 1 FROM subscriptions WHERE user_id = payment_orders.user_id AND version = ?3)
           RETURNING id`,
        )
        .bind(order.id, now, version),
      moveMonths(db, { userId: order.user_id, months: moved, version, orderId: null }),
      write(db, { userId: order.user_id, next, version, now, orderId: null }),
    ]);
    if (settled!.results.length > 0) {
      return console.warn(`Order ${order.id} is refunded in full. Paid time ended ${lastEnd(state)}, now ${lastEnd(next)}.`);
    }
  }
  throw busy();
}

/**
 * The other payments at the price of the order, and what is left of each after its refunds, the most first.
 * Read these after the version: an extra payment that is saved in between makes the write that follows fail.
 */
async function findKeptPayments(
  db: D1Database,
  order: OrderRow,
): Promise<Array<{ payment_id: string; kept_paise: number }>> {
  const { results } = await db
    .prepare(
      `SELECT payment_id, MAX(0, amount_paise - (SELECT COALESCE(SUM(amount_paise), 0) FROM refunds
         WHERE payment_id = extra_payments.payment_id AND currency = extra_payments.currency)) AS kept_paise
       FROM extra_payments
       WHERE order_id = ?1 AND payment_id != ?2 AND amount_paise = ?3 AND currency = ?4
       ORDER BY kept_paise DESC, created_at, payment_id`,
    )
    .bind(order.id, order.payment_id, order.amount_paise, order.currency)
    .all<{ payment_id: string; kept_paise: number }>();
  return results;
}

/**
 * Lets another payment stand for the order. The refunded one is saved with the extra payments, so it is still
 * known when it is reported again. False if the order was settled in the meantime.
 */
async function relyOn(db: D1Database, order: OrderRow, paymentId: string): Promise<boolean> {
  const [, changed] = await db.batch([
    db
      .prepare(
        `INSERT INTO extra_payments (payment_id, order_id, amount_paise, currency, created_at)
         SELECT payment_id, id, amount_paise, currency, COALESCE(paid_at, created_at) FROM payment_orders
         WHERE id = ?1 AND payment_id = ?2 AND refunded_at IS NULL
         ON CONFLICT (payment_id) DO NOTHING`,
      )
      .bind(order.id, order.payment_id),
    db
      .prepare(
        `UPDATE payment_orders SET payment_id = ?3 WHERE id = ?1 AND payment_id = ?2 AND refunded_at IS NULL
         RETURNING id`,
      )
      .bind(order.id, order.payment_id, paymentId),
  ]);
  return changed!.results.length > 0;
}

function lastEnd({ periodEnd, nextPeriodEnd }: SubscriptionState): string {
  return nextPeriodEnd ?? periodEnd;
}

/** Read these after the version: if a payment or refund moves them in between, the write that follows fails. */
async function findMonths(db: D1Database, userId: string): Promise<PaidMonth[]> {
  const { results } = await db
    .prepare(
      `SELECT id, plan, month_end AS "end" FROM payment_orders
       WHERE user_id = ?1 AND status = 'paid' AND refunded_at IS NULL`,
    )
    .bind(userId)
    .all<PaidMonth>();
  return results;
}

/** Goes before `write` in a batch, and changes nothing in the same cases. */
function moveMonths(
  db: D1Database,
  change: { userId: string; months: PaidMonth[]; version: number; orderId: string | null },
): D1PreparedStatement {
  const { userId, months, version, orderId } = change;
  return db
    .prepare(
      `UPDATE payment_orders SET month_end = (SELECT value FROM json_each(?3) WHERE key = payment_orders.id)
       WHERE user_id = ?1 AND id IN (SELECT key FROM json_each(?3))
         AND EXISTS (SELECT 1 FROM subscriptions WHERE user_id = ?1 AND version = ?2)
         AND (?4 IS NULL OR EXISTS (SELECT 1 FROM payment_orders WHERE id = ?4 AND status = 'created'))`,
    )
    .bind(userId, version, JSON.stringify(Object.fromEntries(months.map(({ id, end }) => [id, end]))), orderId);
}

/** Changes nothing if the subscription was written since `version`, or the order was applied. */
function write(
  db: D1Database,
  change: { userId: string; next: SubscriptionState; version: number; now: string; orderId: string | null },
): D1PreparedStatement {
  const { userId, next, version, now, orderId } = change;
  return db
    .prepare(
      `INSERT INTO subscriptions (user_id, plan, period_end, cancel_at_end, next_plan, next_period_end,
         last_order_id, version, updated_at)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8 + 1, ?9
       WHERE ?7 IS NULL OR EXISTS (SELECT 1 FROM payment_orders WHERE id = ?7 AND status = 'created')
       ON CONFLICT (user_id) DO UPDATE SET plan = excluded.plan, period_end = excluded.period_end,
         cancel_at_end = excluded.cancel_at_end, next_plan = excluded.next_plan,
         next_period_end = excluded.next_period_end,
         last_order_id = COALESCE(excluded.last_order_id, last_order_id),
         version = excluded.version, updated_at = excluded.updated_at
         WHERE subscriptions.version = ?8
       RETURNING version`,
    )
    .bind(
      userId,
      next.plan,
      next.periodEnd,
      next.cancelAtEnd ? 1 : 0,
      next.nextPlan,
      next.nextPeriodEnd,
      orderId,
      version,
      now,
    );
}

function busy(): HttpError {
  return new HttpError(503, "busy", "Please try again shortly.", {}, { "Retry-After": "1" });
}
