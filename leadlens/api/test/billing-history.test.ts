import { createHmac } from "node:crypto";
import type { BillingHistory } from "@leadlens/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApi } from "./helpers";

const SECRET = "webhook-secret";
const NOW = "2026-12-10T09:00:00.000Z";
const LATER = "2026-12-12T09:00:00.000Z";
const PRICE = 49_900;

let api: ReturnType<typeof createApi>;
let user: Awaited<ReturnType<typeof api.signIn>>;
let refunds = 0;

beforeEach(async () => {
  vi.useFakeTimers({ now: new Date(NOW), toFake: ["Date"] });
  for (const method of ["error", "warn"] as const) vi.spyOn(console, method).mockImplementation(() => {});
  refunds = 0;
  api = createApi();
  api.env.RAZORPAY_WEBHOOK_SECRET = SECRET;
  user = await api.signIn("asha");
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** An order as the checkout saves it. */
function order(id: string, owner = user.id, createdAt = NOW) {
  api.db.sqlite
    .prepare(
      `INSERT INTO payment_orders (id, user_id, plan, amount_paise, currency, status, created_at)
       VALUES (?, ?, 'pro', ?, 'INR', 'created', ?)`,
    )
    .run(id, owner, PRICE, createdAt);
}
/** Payments and refunds arrive through the real webhook, so the rows are what production writes. */
async function deliver(event: string, payload: unknown, status = 200) {
  const body = JSON.stringify({ event, payload });
  const signature = createHmac("sha256", SECRET).update(body).digest("hex");
  const reply = await api.send("POST", "/webhooks/razorpay", { body, headers: { "X-Razorpay-Signature": signature } });
  expect(reply.status).toBe(status);
}
const pay = (orderId: string, id: string) =>
  deliver("order.paid", { payment: { entity: { id, order_id: orderId, amount: PRICE, currency: "INR", status: "captured" } } });
const refund = (paymentId: string, amount: number, currency = "INR", status = 200) =>
  deliver("refund.processed", {
    refund: { entity: { id: `rfnd_${++refunds}`, payment_id: paymentId, amount, currency, status: "processed" } },
  }, status);
async function history(of = user): Promise<BillingHistory["orders"]> {
  const { status, body } = await of.send("GET", "/billing/history");
  expect(status).toBe(200);
  return body.orders;
}

describe("billing history", () => {
  it("is refused without a session", async () => {
    expect((await api.send("GET", "/billing/history")).status).toBe(401);
  });

  it("is an empty list before the first order", async () => {
    expect((await user.send("GET", "/billing/history")).body).toEqual({ orders: [] });
  });

  it("shows an order that was never paid", async () => {
    order("order_1");
    expect(await history()).toEqual([{
      orderId: "order_1", plan: "pro", amountPaise: PRICE, currency: "INR", status: "created", state: "checkout_incomplete",
      paymentId: null, createdAt: NOW, paidAt: null, chargedAt: null, monthEnd: null, refundedAt: null,
      refundedPaise: 0, refunds: [], extraPayments: [],
    }]);
  });

  it("shows a paid order without refunds", async () => {
    order("order_1");
    await pay("order_1", "pay_1");
    expect(await history()).toEqual([{
      orderId: "order_1", plan: "pro", amountPaise: PRICE, currency: "INR", status: "paid", state: "paid",
      paymentId: "pay_1", createdAt: NOW, paidAt: NOW, chargedAt: NOW, monthEnd: "2027-01-10T09:00:00.000Z", refundedAt: null,
      refundedPaise: 0, refunds: [], extraPayments: [],
    }]);
  });

  it("shows each part of a refund, until the parts reach the whole amount", async () => {
    order("order_1");
    await pay("order_1", "pay_1");
    await refund("pay_1", 20_000);
    const part = { id: "rfnd_1", amountPaise: 20_000, currency: "INR", createdAt: NOW };
    expect(await history()).toMatchObject([
      { state: "partially_refunded", refundedPaise: 20_000, refundedAt: null, refunds: [part] },
    ]);
    vi.setSystemTime(new Date(LATER));
    await refund("pay_1", 29_900);
    expect(await history()).toMatchObject([{
      state: "refunded", refundedPaise: PRICE, refundedAt: LATER,
      refunds: [{ id: "rfnd_2", amountPaise: 29_900, currency: "INR", createdAt: LATER }, part],
    }]);
  });

  it("lists a refund in another currency, but does not add it up", async () => {
    order("order_1");
    await pay("order_1", "pay_1");
    await refund("pay_1", PRICE, "USD");
    expect(await history()).toMatchObject([{ state: "paid", refundedPaise: 0, refunds: [{ currency: "USD" }] }]);
  });

  it("marks an extra payment as a duplicate, and follows its own refunds", async () => {
    order("order_1");
    await pay("order_1", "pay_1");
    await pay("order_1", "pay_2");
    const own = { paymentId: "pay_1", state: "paid", refundedPaise: 0, refunds: [] };
    expect(await history()).toMatchObject([{
      ...own,
      extraPayments: [{
        paymentId: "pay_2", amountPaise: PRICE, currency: "INR", state: "duplicate_kept", createdAt: NOW, refundedPaise: 0, refunds: [],
      }],
    }]);
    await refund("pay_2", 20_000);
    expect(await history()).toMatchObject([
      { ...own, extraPayments: [{ state: "duplicate_partially_refunded", refundedPaise: 20_000 }] },
    ]);
    await refund("pay_2", 29_900);
    expect(await history()).toMatchObject([{
      ...own, extraPayments: [{ state: "duplicate_refunded", refundedPaise: PRICE, refunds: [{ id: "rfnd_2" }, { id: "rfnd_1" }] }],
    }]);
  });

  it("shows two charges, not three, once the order relies on the extra payment", async () => {
    order("order_1");
    await pay("order_1", "pay_1");
    vi.setSystemTime(new Date(LATER));
    await pay("order_1", "pay_2");
    await refund("pay_1", PRICE);
    const [shown] = await history();
    expect(shown).toMatchObject({
      paymentId: "pay_2", state: "paid", paidAt: NOW, chargedAt: LATER, refundedPaise: 0, refundedAt: null,
    });
    expect(shown!.extraPayments).toHaveLength(1);
    expect(shown!.extraPayments).toMatchObject([
      { paymentId: "pay_1", state: "duplicate_refunded", createdAt: NOW, refundedPaise: PRICE },
    ]);
  });

  it("shows a payment that arrives after the order was refunded", async () => {
    order("order_1");
    await pay("order_1", "pay_1");
    await refund("pay_1", PRICE);
    await pay("order_1", "pay_2");
    expect(await history()).toMatchObject([{
      paymentId: "pay_1", state: "refunded", refundedAt: NOW, extraPayments: [{ paymentId: "pay_2", state: "duplicate_kept" }],
    }]);
  });

  it("never shows what belongs to others or to nobody", async () => {
    const other = await api.signIn("ravi");
    order("order_1");
    order("order_10", other.id);
    await pay("order_1", "pay_1");
    // Ids that start like the user's own, or differ only in case.
    await pay("order_10", "pay_10");
    await pay("order_10", "PAY_1");
    await refund("pay_10", 10_000);
    await refund("PAY_1", 20_000);
    await refund("pay_1_unknown", 30_000);
    // The user's unpaid order has no payment, and must not pick up a refund without an order.
    order("order_2");
    await refund("pay_unknown", 30_000);

    const mine = await history();
    expect(mine.map(({ orderId }) => orderId)).toEqual(["order_2", "order_1"]);
    for (const shown of mine) expect(shown).toMatchObject({ refundedPaise: 0, refunds: [], extraPayments: [] });
    expect(await history(other)).toMatchObject([{
      orderId: "order_10", refundedPaise: 10_000, refunds: [{ id: "rfnd_1" }],
      extraPayments: [{ paymentId: "PAY_1", refundedPaise: 20_000, refunds: [{ id: "rfnd_2" }] }],
    }]);
  });

  /** One order per minute, 0 to 104. Saved in mixed order, so the answer cannot be right by accident. */
  function manyOrders() {
    for (let i = 0; i < 105; i++) {
      const minute = (i * 2) % 105;
      order(`order_${minute}`, user.id, new Date(Date.parse(NOW) + minute * 60_000).toISOString());
    }
  }
  const newest = (count: number) => Array.from({ length: count }, (_, i) => `order_${104 - i}`);

  it("shows the newest 100 paid orders, the newest first, in one batch", async () => {
    manyOrders();
    api.db.sqlite.exec("UPDATE payment_orders SET status = 'paid', payment_id = 'pay_' || id");
    const batch = vi.spyOn(api.db, "batch");
    expect((await history()).map(({ orderId }) => orderId)).toEqual(newest(100));
    expect(batch).toHaveBeenCalledTimes(1);
    expect(batch.mock.calls[0]![0]).toHaveLength(3);
  });

  it("keeps an old paid order, with its refund and extra payment, behind many abandoned checkouts", async () => {
    manyOrders();
    await pay("order_0", "pay_1");
    await pay("order_0", "pay_2");
    await refund("pay_1", 10_000);
    const shown = await history();
    expect(shown.map(({ orderId }) => orderId)).toEqual([...newest(99), "order_0"]);
    expect(shown.at(-1)).toMatchObject({
      state: "partially_refunded", refundedPaise: 10_000, extraPayments: [{ paymentId: "pay_2", state: "duplicate_kept" }],
    });
  });

  it("answers 503 while the database is down, and works again after", async () => {
    order("order_1");
    api.db.outage = new Error("D1_ERROR: Network connection lost.");
    expect((await user.send("GET", "/billing/history")).status).toBe(503);
    api.db.outage = null;
    expect(await history()).toHaveLength(1);
  });

  it("counts each charge and refund once while a refund is being applied", async () => {
    order("order_1");
    await pay("order_1", "pay_1");
    await pay("order_1", "pay_2");
    const [, ...replies] = await Promise.all([refund("pay_1", PRICE), ...Array.from({ length: 12 }, () => history())]);
    for (const shown of [...replies, await history()] as BillingHistory["orders"][]) {
      const { paymentId, refundedPaise, extraPayments } = shown[0]!;
      expect([paymentId, ...extraPayments.map((extra) => extra.paymentId)].sort()).toEqual(["pay_1", "pay_2"]);
      expect(refundedPaise + extraPayments[0]!.refundedPaise).toBeOneOf([0, PRICE]);
    }
  });

  it("says that the money is back but the month is not settled when the database fails in between", async () => {
    order("order_1");
    await pay("order_1", "pay_1");
    api.db.before("UPDATE payment_orders SET refunded_at", () => { throw new Error("D1_ERROR: Network connection lost."); });
    await refund("pay_1", PRICE, "INR", 503);
    expect(await history()).toMatchObject([{ state: "refunded", refundedPaise: PRICE, refundedAt: null }]);
  });
});
