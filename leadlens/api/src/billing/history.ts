import type {
  BillingExtraPayment, BillingHistory, BillingOrderState, BillingRefund, PaidPlan,
} from "@leadlens/shared";

/** Orders in one answer. Each paid one bought a month, so this is years of them. The account export has them all. */
const MAX_ORDERS = 100;

/**
 * The orders to show. ?1 is the user. Paid ones are picked first: every opened checkout saves an order, and a
 * hundred abandoned ones must not push out what the user paid for. Extra payments and refunds are only ever
 * looked up from here, so nothing of another user can appear, and one value is bound however long the history
 * is. CROSS JOIN makes SQLite start from these orders instead of reading the extra payments of everybody.
 */
const SHOWN = `WITH shown AS (
  SELECT * FROM payment_orders WHERE user_id = ?1
  ORDER BY status = 'paid' DESC, created_at DESC, id DESC LIMIT ${MAX_ORDERS})`;

interface OrderRow {
  id: string;
  plan: PaidPlan;
  amount_paise: number;
  currency: string;
  status: "created" | "paid";
  payment_id: string | null;
  created_at: string;
  paid_at: string | null;
  month_end: string | null;
  refunded_at: string | null;
}

interface ExtraPaymentRow {
  payment_id: string;
  order_id: string;
  amount_paise: number;
  currency: string;
  created_at: string;
}

interface RefundRow {
  id: string;
  payment_id: string;
  amount_paise: number;
  currency: string;
  created_at: string;
}

/**
 * What the user paid and got back. One batch, so orders, payments and refunds are from the same moment. That
 * moment may be between a refund being saved and its order being settled: `refundedAt` is still null then.
 */
export async function listBillingHistory(db: D1Database, userId: string): Promise<BillingHistory> {
  const [orders, extras, refunds] = await db.batch([
    db.prepare(`${SHOWN} SELECT * FROM shown ORDER BY created_at DESC, id DESC`).bind(userId),
    db
      .prepare(
        `${SHOWN} SELECT e.* FROM shown o CROSS JOIN extra_payments e ON e.order_id = o.id
         ORDER BY e.created_at DESC, e.payment_id DESC`,
      )
      .bind(userId),
    db
      .prepare(
        `${SHOWN} SELECT * FROM refunds WHERE payment_id IN (
           SELECT payment_id FROM shown
           UNION SELECT e.payment_id FROM shown o CROSS JOIN extra_payments e ON e.order_id = o.id)
         ORDER BY created_at DESC, id DESC`,
      )
      .bind(userId),
  ]) as [D1Result<OrderRow>, D1Result<ExtraPaymentRow>, D1Result<RefundRow>];

  const refundsOf = (paymentId: string | null) => refunds.results.filter((refund) => refund.payment_id === paymentId);
  return {
    orders: orders.results.map((order) => {
      const returned = describeRefunds(order, refundsOf(order.payment_id));
      const saved = extras.results.filter((extra) => extra.order_id === order.id);
      // When an order came to rely on an extra payment, that one is still saved as extra. It is the order's own
      // payment now, and showing it twice would look like another charge.
      const own = saved.find((extra) => extra.payment_id === order.payment_id);
      return {
        orderId: order.id,
        plan: order.plan,
        amountPaise: order.amount_paise,
        currency: order.currency,
        status: order.status,
        state: orderState(order, returned.refundedPaise),
        paymentId: order.payment_id,
        createdAt: order.created_at,
        paidAt: order.paid_at,
        chargedAt: own?.created_at ?? order.paid_at,
        monthEnd: order.month_end,
        refundedAt: order.refunded_at,
        ...returned,
        extraPayments: saved
          .filter((extra) => extra !== own)
          .map((extra) => describeExtraPayment(extra, refundsOf(extra.payment_id))),
      };
    }),
  };
}

function describeExtraPayment(extra: ExtraPaymentRow, rows: RefundRow[]): BillingExtraPayment {
  const returned = describeRefunds(extra, rows);
  return {
    paymentId: extra.payment_id,
    amountPaise: extra.amount_paise,
    currency: extra.currency,
    state: `duplicate_${howMuchIsBack(extra.amount_paise, returned.refundedPaise)}`,
    createdAt: extra.created_at,
    ...returned,
  };
}

/** Every refund is listed, but the sum counts only the payment's currency, as when a refund is settled. */
function describeRefunds(
  payment: { currency: string },
  rows: RefundRow[],
): { refundedPaise: number; refunds: BillingRefund[] } {
  return {
    refundedPaise: rows.reduce((sum, row) => (row.currency === payment.currency ? sum + row.amount_paise : sum), 0),
    refunds: rows.map((row) => ({
      id: row.id,
      amountPaise: row.amount_paise,
      currency: row.currency,
      createdAt: row.created_at,
    })),
  };
}

function orderState(order: OrderRow, refundedPaise: number): BillingOrderState {
  if (order.status === "created") return "checkout_incomplete";
  const back = howMuchIsBack(order.amount_paise, refundedPaise);
  return back === "kept" ? "paid" : back;
}

/** About the money only. Whether the month was taken back is in `refundedAt`. */
function howMuchIsBack(amountPaise: number, refundedPaise: number): "kept" | "partially_refunded" | "refunded" {
  if (refundedPaise === 0) return "kept";
  return refundedPaise < amountPaise ? "partially_refunded" : "refunded";
}
