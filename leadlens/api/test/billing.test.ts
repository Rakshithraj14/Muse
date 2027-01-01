import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApi } from "./helpers";

const SECRET = "webhook-secret";
const NOW = new Date("2026-12-10T09:00:00.000Z");
const PRICES = { pro: 49_900, team: 149_900 };

/** Stands in for Razorpay's order endpoint. */
const razorpay = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
let api: ReturnType<typeof createApi>;
let user: Awaited<ReturnType<typeof api.signIn>>;
let orders = 0;
let payments = 0;

beforeEach(async () => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  vi.stubGlobal("fetch", razorpay);
  for (const method of ["error", "warn"] as const) vi.spyOn(console, method).mockImplementation(() => {});
  razorpay.mockReset().mockImplementation(async (_url, init) => {
    const { amount, currency } = JSON.parse(init.body as string);
    return Response.json({ id: `order_${++orders}`, amount, currency, status: "created" });
  });
  api = createApi();
  Object.assign(api.env, {
    RAZORPAY_KEY_ID: "rzp_test_key", RAZORPAY_KEY_SECRET: "key-secret", RAZORPAY_WEBHOOK_SECRET: SECRET,
  });
  for (const [id, price] of Object.entries(PRICES)) {
    api.db.sqlite.prepare("UPDATE plans SET price_paise = ? WHERE id = ?").run(price, id);
  }
  user = await api.signIn("asha");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Sessions last a week, so the user signs in again. */
async function travelTo(time: string) {
  vi.setSystemTime(new Date(time));
  user = await api.signIn("asha");
}
const checkout = (plan: "pro" | "team") => user.send("POST", "/subscription/checkout", { plan });
const current = async () => (await user.send("GET", "/subscription")).body;
const sign = (body: string, secret = SECRET) => createHmac("sha256", secret).update(body).digest("hex");

function paymentEvent(orderId: string, amount: number, changes: Record<string, unknown> = {}, event = "order.paid") {
  const entity = { id: `pay_${++payments}`, order_id: orderId, amount, currency: "INR", status: "captured", ...changes };
  return JSON.stringify({ entity: "event", event, payload: { payment: { entity } } });
}
const deliver = (body: string, signature: string | null = sign(body)) =>
  api.send("POST", "/webhooks/razorpay", { body, headers: signature ? { "X-Razorpay-Signature": signature } : {} });
async function buy(plan: "pro" | "team") {
  const { body } = await checkout(plan);
  return deliver(paymentEvent(body.orderId, body.amountPaise));
}

describe("checkout", () => {
  it("makes an order at the price in the database and grants nothing yet", async () => {
    const { status, body } = await checkout("pro");
    expect(status).toBe(201);
    expect(body).toMatchObject({ amountPaise: 49_900, currency: "INR", keyId: "rzp_test_key" });
    expect(JSON.stringify(body)).not.toContain("key-secret");
    const [url, init] = razorpay.mock.calls[0]!;
    expect(url).toBe("https://api.razorpay.com/v1/orders");
    expect(new Headers(init.headers).get("Authorization")).toBe(`Basic ${btoa("rzp_test_key:key-secret")}`);
    expect(JSON.parse(init.body as string).receipt.length).toBeLessThanOrEqual(40);
    expect(await current()).toMatchObject({ plan: "free", status: "none" });
  });

  it.each([
    ["is down", async () => { throw new TypeError("fetch failed"); }],
    ["does not answer in time", async () => { throw new DOMException("", "TimeoutError"); }],
    ["answers with an error", async () => new Response("no", { status: 500 })],
    ["answers with something else", async () => Response.json({ hello: 1 })],
    ["makes an order for another amount", async () => Response.json({ id: "order_x", amount: 1, currency: "INR" })],
  ])("says that nothing was charged when Razorpay %s, and works again after", async (_name, reply) => {
    razorpay.mockImplementationOnce(reply as never);
    expect(await checkout("pro")).toMatchObject({ status: 503, body: { error: { code: "payments_unavailable" } } });
    expect((await checkout("pro")).status).toBe(201);
  });

  it("does not hand out an order that could not be saved", async () => {
    razorpay.mockImplementationOnce(async () => {
      api.db.outage = new Error("D1_ERROR: Network connection lost.");
      return Response.json({ id: "order_lost", amount: 49_900, currency: "INR" });
    });
    const { status, body } = await checkout("pro");
    expect(status).toBe(503);
    expect(JSON.stringify(body)).not.toContain("order_lost");
  });

  it("refuses plans without a price, unknown plans and missing keys", async () => {
    expect((await user.send("POST", "/subscription/checkout", { plan: "free" })).status).toBe(400);
    api.db.sqlite.exec("UPDATE plans SET price_paise = NULL WHERE id = 'pro'");
    expect((await checkout("pro")).body.error.code).toBe("not_for_sale");
    api.env.RAZORPAY_KEY_SECRET = "";
    expect((await checkout("team")).body.error.code).toBe("payments_unavailable");
    expect(razorpay).not.toHaveBeenCalled();
  });
});

describe("the webhook", () => {
  it("starts the plan once the payment is reported", async () => {
    expect((await buy("pro")).status).toBe(200);
    expect(await current()).toMatchObject({ plan: "pro", status: "active", periodEnd: "2027-01-10T09:00:00.000Z" });
    expect((await user.send("GET", "/auth/me")).body.user.plan).toBe("pro");
  });

  it("matches a signature worked out outside this code", async () => {
    // printf '%s' '{"event":"x"}' | openssl dgst -sha256 -hmac webhook-secret
    const signature = "20b555737f54d9abc155b5a876ce9f5425666a91327a6fe0855f179ed61a7b97";
    expect((await deliver('{"event":"x"}', signature)).status).toBe(200);
  });

  it.each([
    ["no signature", () => null],
    ["another secret", (body: string) => sign(body, "key-secret")],
    ["a signature of another body", () => sign("{}")],
    ["no hex", () => "z".repeat(64)],
    ["a shortened signature", (body: string) => sign(body).slice(0, 32)],
  ])("refuses %s", async (_name, signature) => {
    const { body } = await checkout("pro");
    const event = paymentEvent(body.orderId, body.amountPaise);
    expect((await deliver(event, signature(event))).status).toBe(401);
    expect((await current()).plan).toBe("free");
  });

  it("checks the exact bytes, not the parsed JSON", async () => {
    const event = paymentEvent("order_1", 1);
    expect((await deliver(JSON.stringify(JSON.parse(event), null, 1), sign(event))).status).toBe(401);
  });

  it("applies a payment once, however often and in whichever form it is reported", async () => {
    const { body } = await checkout("pro");
    const paid = paymentEvent(body.orderId, body.amountPaise, { id: "pay_same" });
    const captured = paymentEvent(body.orderId, body.amountPaise, { id: "pay_same" }, "payment.captured");
    const replies = await Promise.all([paid, captured, paid, captured, paid].map((event) => deliver(event)));
    expect(replies.map(({ status }) => status)).toEqual([200, 200, 200, 200, 200]);
    await deliver(paid);
    expect((await current()).periodEnd).toBe("2027-01-10T09:00:00.000Z");
  });

  it("applies two different payments at the same moment both", async () => {
    const [first, second] = [(await checkout("pro")).body, (await checkout("pro")).body];
    await Promise.all([first, second].map(({ orderId }) => deliver(paymentEvent(orderId, PRICES.pro))));
    expect((await current()).periodEnd).toBe("2027-02-10T09:00:00.000Z");
  });

  it("keeps a payment that arrives while the user cancels", async () => {
    await buy("pro");
    await travelTo("2027-01-08T09:00:00.000Z");
    const { body } = await checkout("pro");
    await Promise.all([
      deliver(paymentEvent(body.orderId, body.amountPaise)),
      user.send("POST", "/subscription/cancel"),
    ]);
    expect((await current()).periodEnd).toBe("2027-02-10T09:00:00.000Z");
  });

  it("applies the payment when Razorpay sends it again after an outage", async () => {
    const { body } = await checkout("pro");
    const event = paymentEvent(body.orderId, body.amountPaise);
    api.db.outage = new Error("D1_ERROR: Network connection lost.");
    expect((await deliver(event)).status).toBe(503);
    api.db.outage = null;
    expect((await deliver(event)).status).toBe(200);
    expect((await current()).plan).toBe("pro");
  });

  it.each([
    ["a lower amount", { amount: 100 }],
    ["another currency", { currency: "USD" }],
    ["a payment that is only authorized", { status: "authorized" }],
    ["an unknown order", { order_id: "order_unknown" }],
    ["a payment without an order", { order_id: null }],
  ])("accepts and logs %s, but grants nothing", async (_name, changes) => {
    const { body } = await checkout("pro");
    expect((await deliver(paymentEvent(body.orderId, PRICES.pro, changes))).status).toBe(200);
    expect(console.error).toHaveBeenCalled();
    expect((await current()).plan).toBe("free");
  });

  it("ignores other events, refuses broken ones, and fails without its secret", async () => {
    expect((await deliver('{"event":"refund.created"}')).status).toBe(200);
    expect((await deliver('{"event":"order.paid","payload":{}}')).status).toBe(400);
    expect((await deliver("not json")).status).toBe(400);
    api.env.RAZORPAY_WEBHOOK_SECRET = "";
    expect((await deliver('{"event":"x"}')).status).toBe(500);
  });
});

describe("refunds", () => {
  let refunds = 0;
  function refundEvent(paymentId: string, amount: number, changes: Record<string, unknown> = {}, event = "refund.processed") {
    const entity = {
      id: `rfnd_${++refunds}`, entity: "refund", payment_id: paymentId, amount, currency: "INR", status: "processed", ...changes,
    };
    return JSON.stringify({ entity: "event", event, contains: ["refund", "payment"], payload: { refund: { entity } } });
  }
  /** Buys a month and returns the payment's id. */
  async function paid(plan: "pro" | "team") {
    expect((await buy(plan)).status).toBe(200);
    return `pay_${payments}`;
  }
  const refundAll = (paymentId: string, plan: "pro" | "team" = "pro") => deliver(refundEvent(paymentId, PRICES[plan]));
  const saved = () => api.db.sqlite.prepare("SELECT COUNT(*) AS n FROM refunds").get()!.n;
  const FIRST_END = "2027-01-10T09:00:00.000Z";
  const monthEnd = (paymentId: string) =>
    api.db.sqlite.prepare("SELECT month_end FROM payment_orders WHERE payment_id = ?").get(paymentId)!.month_end;

  it("ends the plan at once after a full refund, and lets the user buy again", async () => {
    const payment = await paid("pro");
    await user.send("POST", "/subscription/cancel");
    await travelTo("2026-12-15T09:00:00.000Z");
    expect((await refundAll(payment)).status).toBe(200);
    expect(await current()).toEqual({ plan: "free", status: "expired", periodEnd: null, nextPlan: null, nextPeriodEnd: null });
    await paid("pro");
    expect(await current()).toMatchObject({ plan: "pro", periodEnd: "2027-01-15T09:00:00.000Z" });
  });

  it("applies a refund once, also when it is reported again at the same moment or after a new payment", async () => {
    const first = await paid("pro");
    await travelTo("2027-01-05T09:00:00.000Z");
    await paid("pro");
    const event = refundEvent(first, PRICES.pro);
    const replies = await Promise.all([event, event, event, event].map((body) => deliver(body)));
    expect(replies.map(({ status }) => status)).toEqual([200, 200, 200, 200]);
    expect((await current()).periodEnd).toBe(FIRST_END);
    await paid("pro");
    await deliver(event);
    expect((await current()).periodEnd).toBe("2027-02-10T09:00:00.000Z");
    expect(saved()).toBe(1);
  });

  it("keeps the plan after a partial refund, until the parts reach the whole amount", async () => {
    const payment = await paid("pro");
    const part = refundEvent(payment, 20_000);
    for (const body of [part, part, part]) expect((await deliver(body)).status).toBe(200);
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("20000 of 49900"));
    expect(await current()).toMatchObject({ plan: "pro", status: "active", periodEnd: FIRST_END });
    await deliver(refundEvent(payment, 29_900));
    expect((await current()).plan).toBe("free");
  });

  it("counts two parts that arrive at the same moment", async () => {
    const payment = await paid("pro");
    await Promise.all([20_000, 29_900].map((amount) => deliver(refundEvent(payment, amount))));
    expect((await current()).plan).toBe("free");
  });

  it.each([
    ["created", "refund.created", "pending"],
    // Razorpay may already say so here; refund.processed follows.
    ["created as processed", "refund.created", "processed"],
    ["failed", "refund.failed", "failed"],
    ["still pending", "refund.processed", "pending"],
  ])("changes nothing for a refund that is %s", async (_name, event, status) => {
    const payment = await paid("pro");
    expect((await deliver(refundEvent(payment, PRICES.pro, { status }, event))).status).toBe(200);
    expect(await current()).toMatchObject({ plan: "pro", periodEnd: FIRST_END });
    expect(saved()).toBe(0);
  });

  it("accepts refunds of an unknown payment and in another currency, but changes nothing", async () => {
    const payment = await paid("pro");
    expect((await refundAll("pay_unknown")).status).toBe(200);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("no paid order"));
    expect((await deliver(refundEvent(payment, PRICES.pro, { currency: "USD" }))).status).toBe(200);
    expect(await current()).toMatchObject({ plan: "pro", periodEnd: FIRST_END });
  });

  describe("of an order that was paid twice", () => {
    let order: string;
    const extras = () =>
      api.db.sqlite.prepare("SELECT payment_id FROM extra_payments ORDER BY payment_id").all().map((row) => row.payment_id);
    const reliesOn = () =>
      api.db.sqlite.prepare("SELECT payment_id FROM payment_orders WHERE id = ?").get(order)!.payment_id;
    const pay = (id: string, changes: Record<string, unknown> = {}) =>
      deliver(paymentEvent(order, PRICES.pro, { id, ...changes }));
    const part = (paymentId: string, amount: number) => deliver(refundEvent(paymentId, amount));
    const KEPT = { plan: "pro", status: "active", periodEnd: FIRST_END };
    const ENDED = { plan: "free", status: "expired" };

    beforeEach(async () => {
      order = (await checkout("pro")).body.orderId;
      expect((await pay("pay_one")).status).toBe(200);
    });

    it("saves the extra payment once and logs it, but changes nothing", async () => {
      const before = await current();
      const replies = await Promise.all([1, 2, 3, 4].map(() => pay("pay_two")));
      replies.push(await pay("pay_two"));
      expect(replies.map(({ status }) => status)).toEqual([200, 200, 200, 200, 200]);
      expect(api.db.sqlite.prepare("SELECT * FROM extra_payments").all()).toEqual([
        { payment_id: "pay_two", order_id: order, amount_paise: PRICES.pro, currency: "INR", created_at: NOW.toISOString() },
      ]);
      expect(console.error).toHaveBeenCalledWith(expect.stringMatching(/pay_two .* extra payment .* review/));
      expect(await current()).toEqual(before);
      expect(reliesOn()).toBe("pay_one");
    });

    it("applies one and saves the other when both arrive at the same moment", async () => {
      order = (await checkout("team")).body.orderId;
      await Promise.all(["pay_a", "pay_b"].map((id) => pay(id, { amount: PRICES.team })));
      expect([reliesOn(), ...extras()].sort()).toEqual(["pay_a", "pay_b"]);
      expect(await current()).toMatchObject({ plan: "team", periodEnd: FIRST_END });
    });

    it("saves the extra payment when Razorpay sends it again after an outage", async () => {
      api.db.before("UPDATE subscriptions SET version", () => { throw new Error("D1_ERROR: Network connection lost."); });
      expect((await pay("pay_two")).status).toBe(503);
      expect(extras()).toEqual([]);
      expect((await pay("pay_two")).status).toBe(200);
      expect(extras()).toEqual(["pay_two"]);
    });

    it("keeps the plan when only the extra payment is refunded", async () => {
      await pay("pay_two");
      await refundAll("pay_two");
      expect(await current()).toMatchObject(KEPT);
      expect(reliesOn()).toBe("pay_one");
    });

    it("keeps the plan when the first is refunded, until the extra payment is refunded too", async () => {
      await pay("pay_two");
      const event = refundEvent("pay_one", PRICES.pro);
      await Promise.all([event, event, event].map((body) => deliver(body)));
      expect(await current()).toMatchObject(KEPT);
      expect(reliesOn()).toBe("pay_two");
      // Reported again, the first payment is still known and buys nothing.
      await pay("pay_one");
      await deliver(event);
      expect(extras()).toEqual(["pay_one", "pay_two"]);
      expect(await current()).toMatchObject(KEPT);
      await part("pay_two", 20_000);
      expect(await current()).toMatchObject(KEPT);
      await part("pay_two", 29_900);
      expect(await current()).toMatchObject(ENDED);
    });

    it.each([
      ["the first one first", ["pay_one", "pay_two"]],
      ["the extra one first", ["pay_two", "pay_one"]],
    ])("takes one month back when both are refunded, %s", async (_name, ids) => {
      await pay("pay_two");
      await travelTo("2027-01-05T09:00:00.000Z");
      await paid("pro");
      for (const id of ids) await refundAll(id);
      expect(await current()).toMatchObject(KEPT);
      for (const id of ids) {
        await refundAll(id);
        await pay(id);
      }
      expect(await current()).toMatchObject(KEPT);
    });

    it("takes one month back when both are refunded at the same moment", async () => {
      await pay("pay_two");
      await travelTo("2027-01-05T09:00:00.000Z");
      await paid("pro");
      const replies = await Promise.all(["pay_one", "pay_two", "pay_one", "pay_two"].map((id) => refundAll(id)));
      expect(replies.map(({ status }) => status)).toEqual([200, 200, 200, 200]);
      expect(await current()).toMatchObject(KEPT);
    });

    it("keeps the plan after partial refunds of both, and ends it when the rest does not cover the price", async () => {
      await pay("pay_two");
      await part("pay_one", 20_000);
      await part("pay_two", 29_900);
      expect(await current()).toMatchObject(KEPT);
      await part("pay_one", 29_900);
      expect(await current()).toMatchObject(ENDED);
    });

    it("adds up what is kept of several extra payments", async () => {
      await pay("pay_two");
      await pay("pay_three");
      await part("pay_two", 25_000);
      await part("pay_three", 20_000);
      await refundAll("pay_one");
      expect(await current()).toMatchObject(KEPT);
      expect(reliesOn()).toBe("pay_three");
      await part("pay_three", 29_900);
      expect(await current()).toMatchObject(ENDED);
    });

    it("counts only refunds in the currency of the order", async () => {
      await pay("pay_two");
      await deliver(refundEvent("pay_two", PRICES.pro, { currency: "USD" }));
      await refundAll("pay_one");
      expect(await current()).toMatchObject(KEPT);
    });

    it.each([
      ["a lower amount", { amount: 100 }],
      ["a higher amount", { amount: 99_800 }],
      ["another currency", { currency: "USD" }],
    ])("saves an extra payment of %s for review, but does not count it", async (_name, changes) => {
      await pay("pay_two", changes);
      expect(extras()).toEqual(["pay_two"]);
      await refundAll("pay_one");
      expect(await current()).toMatchObject(ENDED);
    });

    it("does not save an extra payment before it is captured", async () => {
      await pay("pay_two", { status: "authorized" });
      expect(extras()).toEqual([]);
      expect(console.error).toHaveBeenCalledWith(expect.stringContaining("it is authorized"));
      await refundAll("pay_one");
      expect(await current()).toMatchObject(ENDED);
    });

    it("counts a refund that is reported before its extra payment", async () => {
      await refundAll("pay_two");
      await pay("pay_two");
      expect(await current()).toMatchObject(KEPT);
      await refundAll("pay_one");
      expect(await current()).toMatchObject(ENDED);
    });

    it("does not bring the month back for an extra payment that arrives too late, but says so", async () => {
      await refundAll("pay_one");
      await pay("pay_two");
      expect(await current()).toMatchObject(ENDED);
      expect(extras()).toEqual(["pay_two"]);
      expect(console.error).toHaveBeenCalledWith(expect.stringContaining("already taken back"));
    });

    it("decides again when the extra payment is saved just before the month is taken back", async () => {
      let late: ReturnType<typeof pay> | undefined;
      const batch = api.db.batch.bind(api.db);
      vi.spyOn(api.db, "batch").mockImplementation(async (statements) => {
        if (!late && statements[0]!.sql.includes("SET refunded_at")) {
          late = pay("pay_two");
          await late;
        }
        return batch(statements);
      });
      expect((await refundAll("pay_one")).status).toBe(200);
      expect((await late!).status).toBe(200);
      expect(await current()).toMatchObject(KEPT);
      expect(reliesOn()).toBe("pay_two");
    });

    it("finishes on the next report when the database goes away before the order relies on the other payment", async () => {
      await pay("pay_two");
      const event = refundEvent("pay_one", PRICES.pro);
      api.db.before("INSERT INTO extra_payments", () => { throw new Error("D1_ERROR: Network connection lost."); });
      expect((await deliver(event)).status).toBe(503);
      expect(reliesOn()).toBe("pay_one");
      expect((await deliver(event)).status).toBe(200);
      expect(await current()).toMatchObject(KEPT);
      expect(reliesOn()).toBe("pay_two");
    });
  });

  it("grants nothing for a payment that is reported after its refund", async () => {
    const { body } = await checkout("pro");
    await refundAll("pay_late");
    expect((await deliver(paymentEvent(body.orderId, PRICES.pro, { id: "pay_late" }))).status).toBe(200);
    expect((await current()).plan).toBe("free");
  });

  it("changes nothing after the plan has expired", async () => {
    const payment = await paid("pro");
    await travelTo("2027-01-20T09:00:00.000Z");
    const row = () => api.db.sqlite.prepare("SELECT plan, period_end FROM subscriptions").get();
    const before = row();
    expect((await refundAll(payment)).status).toBe(200);
    expect(row()).toEqual(before);
  });

  it("takes a month off the end when an older order is refunded", async () => {
    const first = await paid("pro");
    await travelTo("2027-01-05T09:00:00.000Z");
    await paid("pro");
    expect((await current()).periodEnd).toBe("2027-02-10T09:00:00.000Z");
    await refundAll(first);
    expect(await current()).toMatchObject({ plan: "pro", status: "active", periodEnd: FIRST_END });
  });

  it("drops only the renewed month when an early renewal is refunded before that month starts", async () => {
    const first = await paid("pro");
    await travelTo("2027-01-05T09:00:00.000Z");
    const renewal = await paid("pro");
    expect((await current()).periodEnd).toBe("2027-02-10T09:00:00.000Z");
    const event = refundEvent(renewal, PRICES.pro);
    await Promise.all([event, event, event].map((body) => deliver(body)));
    expect(await current()).toMatchObject({ plan: "pro", status: "active", periodEnd: FIRST_END });
    await travelTo("2027-01-10T08:59:59.999Z");
    expect((await current()).plan).toBe("pro");
    await travelTo(FIRST_END);
    expect(await current()).toMatchObject({ plan: "free", status: "expired" });
    // The order before it is still refunded as its own month.
    await travelTo("2027-01-06T09:00:00.000Z");
    await refundAll(first);
    expect((await current()).plan).toBe("free");
  });

  it.each([
    ["at the moment", FIRST_END],
    ["after", "2027-01-12T09:00:00.000Z"],
  ])("ends the plan when an early renewal is refunded %s its month starts", async (_name, time) => {
    await paid("pro");
    await travelTo("2027-01-05T09:00:00.000Z");
    const renewal = await paid("pro");
    await travelTo(time);
    expect((await current()).plan).toBe("pro");
    await refundAll(renewal);
    expect(await current()).toMatchObject({ plan: "free", status: "expired" });
  });

  it("ends the plan when both an order and its early renewal are refunded, the older one first", async () => {
    const first = await paid("pro");
    await travelTo("2027-01-05T09:00:00.000Z");
    const renewal = await paid("pro");
    await refundAll(first);
    expect((await current()).periodEnd).toBe(FIRST_END);
    await refundAll(renewal);
    expect((await current()).plan).toBe("free");
  });

  it("keeps the exact old end when the renewed month is a shorter one", async () => {
    await travelTo("2026-12-31T09:00:00.000Z");
    await paid("pro");
    await travelTo("2027-01-26T09:00:00.000Z");
    const renewal = await paid("pro");
    expect((await current()).periodEnd).toBe("2027-02-28T09:00:00.000Z");
    // One month before 28 February is 28 January, but the renewed month starts on the 31st.
    await travelTo("2027-01-29T09:00:00.000Z");
    await refundAll(renewal);
    expect(await current()).toMatchObject({ plan: "pro", status: "active", periodEnd: "2027-01-31T09:00:00.000Z" });
  });

  it("moves paid lower days back when an early renewal of the higher plan is refunded", async () => {
    await paid("pro");
    await travelTo("2026-12-31T09:00:00.000Z");
    await paid("team");
    await travelTo("2027-01-28T09:00:00.000Z");
    const before = await current();
    expect(before).toMatchObject({ plan: "team", nextPlan: "pro", periodEnd: "2027-01-31T09:00:00.000Z" });
    const renewal = await paid("team");
    expect((await current()).periodEnd).toBe("2027-02-28T09:00:00.000Z");
    await refundAll(renewal, "team");
    expect(await current()).toEqual(before);
  });

  it("leaves a later month alone when the refunded one is already over", async () => {
    const first = await paid("pro");
    await travelTo("2027-03-01T09:00:00.000Z");
    await paid("pro");
    await refundAll(first);
    expect((await current()).periodEnd).toBe("2027-04-01T09:00:00.000Z");
  });

  it("goes back to the paid lower days when an upgrade is refunded", async () => {
    await paid("pro");
    await travelTo("2026-12-31T09:00:00.000Z");
    await refundAll(await paid("team"), "team");
    expect(await current()).toMatchObject({ plan: "pro", periodEnd: FIRST_END, nextPlan: null, nextPeriodEnd: null });
  });

  it("drops only the days after an upgrade when the lower order is refunded", async () => {
    const lower = await paid("pro");
    await travelTo("2026-12-31T09:00:00.000Z");
    await paid("team");
    await refundAll(lower);
    expect(await current()).toMatchObject({ plan: "team", periodEnd: "2027-01-31T09:00:00.000Z", nextPeriodEnd: null });
  });

  it("still finds the lower days when the first month would have been over without the upgrade", async () => {
    const lower = await paid("pro");
    await travelTo("2026-12-31T09:00:00.000Z");
    await paid("team");
    await travelTo("2027-01-15T09:00:00.000Z");
    await refundAll(lower);
    expect(await current()).toMatchObject({ plan: "team", periodEnd: "2027-01-31T09:00:00.000Z", nextPeriodEnd: null });
  });

  it("takes a month off for each refund, also with a renewal in between", async () => {
    const first = await paid("pro");
    await travelTo("2027-01-05T09:00:00.000Z");
    const second = await paid("pro");
    await refundAll(first);
    await paid("pro");
    await refundAll(second);
    expect((await current()).periodEnd).toBe(FIRST_END);
  });

  it("drops only the paid next period when that is refunded, and ends once all is refunded", async () => {
    const higher = await paid("team");
    await user.send("POST", "/subscription/downgrade", { plan: "pro" });
    await travelTo("2027-01-05T09:00:00.000Z");
    const lower = await paid("pro");
    await refundAll(lower);
    expect(await current()).toMatchObject({ plan: "team", periodEnd: FIRST_END, nextPlan: null, nextPeriodEnd: null });
    await refundAll(higher, "team");
    expect((await current()).plan).toBe("free");
  });

  it("starts the paid lower month when the higher order before it is refunded, and ends once both are", async () => {
    const higher = await paid("team");
    await user.send("POST", "/subscription/downgrade", { plan: "pro" });
    await travelTo("2027-01-05T09:00:00.000Z");
    const lower = await paid("pro");
    await refundAll(higher, "team");
    expect(await current()).toMatchObject({ plan: "pro", periodEnd: "2027-02-05T09:00:00.000Z", nextPlan: null });
    expect(monthEnd(lower)).toBe("2027-02-05T09:00:00.000Z");
    await refundAll(lower);
    expect((await current()).plan).toBe("free");
  });

  it("takes a month of the refunded plan, not the lower days that wait behind its renewal", async () => {
    const lower = await paid("pro");
    await travelTo("2026-12-31T09:00:00.000Z");
    const higher = await paid("team");
    await travelTo("2027-01-28T09:00:00.000Z");
    const before = await current();
    const renewal = await paid("team");
    await refundAll(higher, "team");
    expect(await current()).toEqual(before);
    expect([renewal, lower].map(monthEnd)).toEqual([before.periodEnd, before.nextPeriodEnd]);
  });

  it("does not cut into a newer month when an order that an earlier refund moved is refunded late", async () => {
    const first = await paid("pro");
    await travelTo("2027-01-05T09:00:00.000Z");
    const second = await paid("pro");
    await refundAll(first);
    expect(monthEnd(second)).toBe(FIRST_END);
    const third = await paid("pro");
    await travelTo("2027-01-12T09:00:00.000Z");
    await refundAll(second);
    expect(await current()).toMatchObject({ plan: "pro", periodEnd: "2027-02-10T09:00:00.000Z" });
    expect(monthEnd(third)).toBe("2027-02-10T09:00:00.000Z");
  });

  it("keeps two lower months apart behind an upgrade, so a late refund of the first leaves the second", async () => {
    const first = await paid("pro");
    await travelTo("2027-01-05T09:00:00.000Z");
    const second = await paid("pro");
    await paid("team");
    expect([first, second].map(monthEnd)).toEqual(["2027-02-10T09:00:00.000Z", "2027-03-13T09:00:00.000Z"]);
    await travelTo("2027-02-12T09:00:00.000Z");
    await refundAll(first);
    expect(await current()).toMatchObject({ plan: "pro", periodEnd: "2027-03-13T09:00:00.000Z" });
  });

  it("logs a refund for review when its order has no month end, and leaves the other order alone", async () => {
    const first = await paid("pro");
    await travelTo("2027-01-05T09:00:00.000Z");
    const second = await paid("pro");
    // As left by an older version of the API that applies a payment right after the migration.
    api.db.sqlite.prepare("UPDATE payment_orders SET month_end = NULL WHERE payment_id = ?").run(first);
    const before = await current();
    expect((await refundAll(first)).status).toBe(200);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("no month end"));
    expect(await current()).toEqual(before);
    expect(monthEnd(second)).toBe(before.periodEnd);
  });

  it("moves the lower months once when the same upgrade is reported again at the same moment", async () => {
    const lower = await paid("pro");
    await travelTo("2026-12-31T09:00:00.000Z");
    const { body } = await checkout("team");
    // Stands in for the other delivery, applied after this one has read the order as unpaid.
    api.db.before("SELECT * FROM subscriptions", () => api.db.sqlite.exec(
      `UPDATE subscriptions SET plan = 'team', period_end = '2027-01-31T09:00:00.000Z', next_plan = 'pro',
         next_period_end = '2027-02-10T09:00:00.000Z', last_order_id = '${body.orderId}', version = version + 1;
       UPDATE payment_orders SET month_end = '2027-02-10T09:00:00.000Z' WHERE status = 'paid';
       UPDATE payment_orders SET status = 'paid', payment_id = 'pay_same', paid_at = '2026-12-31T09:00:00.000Z',
         month_end = '2027-01-31T09:00:00.000Z' WHERE id = '${body.orderId}'`,
    ));
    expect((await deliver(paymentEvent(body.orderId, body.amountPaise, { id: "pay_same" }))).status).toBe(200);
    expect(await current()).toMatchObject({ plan: "team", nextPeriodEnd: "2027-02-10T09:00:00.000Z" });
    expect(monthEnd(lower)).toBe("2027-02-10T09:00:00.000Z");
  });

  it("decides again when the subscription changes just before the refund is written", async () => {
    const payment = await paid("pro");
    // Stands in for a renewal that is applied between the refund's reads and its write.
    api.db.before("UPDATE payment_orders SET refunded_at", () => api.db.sqlite.exec(
      `UPDATE subscriptions SET period_end = '2027-02-10T09:00:00.000Z', version = version + 1;
       INSERT INTO payment_orders (id, user_id, plan, amount_paise, currency, status, payment_id, created_at, paid_at, month_end)
       SELECT 'order_race', user_id, plan, amount_paise, currency, 'paid', 'pay_race', created_at,
         '2026-12-10T09:00:01.000Z', '2027-02-10T09:00:00.000Z' FROM payment_orders`,
    ));
    expect((await refundAll(payment)).status).toBe(200);
    expect(await current()).toMatchObject({ plan: "pro", periodEnd: FIRST_END });
  });

  it("applies both a refund and a payment at the same moment", async () => {
    const first = await paid("pro");
    await travelTo("2027-01-05T09:00:00.000Z");
    const second = await paid("pro");
    const { body } = await checkout("team");
    await Promise.all([
      refundAll(first),
      deliver(paymentEvent(body.orderId, PRICES.team)),
    ]);
    expect(await current()).toMatchObject({ plan: "team", nextPlan: "pro", periodEnd: "2027-02-05T09:00:00.000Z" });
    // Five days are left, whichever came first.
    expect((await current()).nextPeriodEnd).toBe("2027-02-10T09:00:00.000Z");
    expect(monthEnd(second)).toBe("2027-02-10T09:00:00.000Z");
  });

  it("ends the plan when the user cancels at the same moment", async () => {
    const payment = await paid("pro");
    const [refunded] = await Promise.all([refundAll(payment), user.send("POST", "/subscription/cancel")]);
    expect(refunded.status).toBe(200);
    expect(await current()).toMatchObject({ plan: "free", status: "expired" });
  });

  it("asks for the refund again while the database is down, also if only half was done", async () => {
    const payment = await paid("pro");
    const event = refundEvent(payment, PRICES.pro);
    const outage = new Error("D1_ERROR: Network connection lost.");
    api.db.outage = outage;
    expect((await deliver(event)).status).toBe(503);
    api.db.outage = null;
    // The refund is saved, and the database goes away before the month is taken back.
    api.db.before("UPDATE payment_orders SET refunded_at", () => { throw outage; });
    expect((await deliver(event)).status).toBe(503);
    expect(saved()).toBe(1);
    expect((await current()).plan).toBe("pro");
    expect((await deliver(event)).status).toBe(200);
    expect((await current()).plan).toBe("free");
  });

  it("answers 503 when the subscription keeps changing", async () => {
    const payment = await paid("pro");
    const change = () => {
      api.db.sqlite.exec("UPDATE subscriptions SET version = version + 1");
      api.db.before("UPDATE payment_orders SET refunded_at", change);
    };
    change();
    const event = refundEvent(payment, PRICES.pro);
    expect((await deliver(event)).status).toBe(503);
    expect((await current()).plan).toBe("pro");
    api.db.before("UPDATE payment_orders SET refunded_at", () => {});
    expect((await deliver(event)).status).toBe(200);
    expect((await current()).plan).toBe("free");
  });

  it("accepts and logs malformed refunds", async () => {
    const payment = await paid("pro");
    for (const body of [
      '{"event":"refund.processed"}',
      '{"event":"refund.processed","payload":{"refund":null}}',
      refundEvent(payment, -1),
      refundEvent(payment, PRICES.pro, { payment_id: null }),
      refundEvent(payment, PRICES.pro, { amount: "49900" }),
    ]) {
      expect((await deliver(body)).status).toBe(200);
      expect(console.error).toHaveBeenLastCalledWith(expect.stringContaining("malformed"), expect.anything());
    }
    expect((await current()).plan).toBe("pro");
  });

  it("refuses a refund with a wrong signature", async () => {
    const payment = await paid("pro");
    const event = refundEvent(payment, PRICES.pro);
    expect((await deliver(event, sign(event, "other"))).status).toBe(401);
    expect((await current()).plan).toBe("pro");
  });
});

describe("changing the subscription", () => {
  it("upgrades at once, and lets the paid lower days follow", async () => {
    await buy("pro");
    await travelTo("2026-12-31T09:00:00.000Z");
    await buy("team");
    expect(await current()).toMatchObject({
      plan: "team", periodEnd: "2027-01-31T09:00:00.000Z", nextPlan: "pro", nextPeriodEnd: "2027-02-10T09:00:00.000Z",
    });
    await travelTo("2027-02-01T00:00:00.000Z");
    expect(await current()).toMatchObject({ plan: "pro", status: "active" });
    await travelTo("2027-02-11T00:00:00.000Z");
    expect(await current()).toMatchObject({ plan: "free", status: "expired" });
  });

  it("downgrades at the end of the period", async () => {
    await buy("team");
    expect((await checkout("pro")).body.error.code).toBe("downgrade_first");
    const { body } = await user.send("POST", "/subscription/downgrade", { plan: "pro" });
    expect(body).toMatchObject({ plan: "team", nextPlan: "pro", nextPeriodEnd: null });
    await travelTo("2027-01-05T09:00:00.000Z");
    await buy("pro");
    expect(await current()).toMatchObject({ plan: "team", nextPeriodEnd: "2027-02-10T09:00:00.000Z" });
    await travelTo("2027-01-11T09:00:00.000Z");
    expect(await current()).toMatchObject({ plan: "pro", periodEnd: "2027-02-10T09:00:00.000Z" });
  });

  it("cancels without taking away paid time, and can be resumed", async () => {
    await buy("pro");
    expect((await user.send("POST", "/subscription/cancel")).body).toMatchObject({ plan: "pro", status: "canceling" });
    expect((await user.send("POST", "/subscription/resume")).body.status).toBe("active");
    await user.send("POST", "/subscription/cancel");
    await travelTo("2027-01-10T09:00:00.000Z");
    expect(await current()).toMatchObject({ plan: "free", status: "expired", periodEnd: null });
  });

  it("raises the scan limit as soon as the upgrade is paid", async () => {
    const limit = async () => {
      const { body } = await user.send("POST", "/ai/scan", {
        id: crypto.randomUUID().replaceAll("-", ""), image: { mimeType: "image/jpeg", data: "/9j/" },
      });
      return body.quota?.limit;
    };
    Object.assign(api.env, { GPUNET_API_KEY: "k" });
    expect(await limit()).toBe(0);
    await buy("pro");
    const contact = { name: "A", phone: "", email: "", company: "", website: "" };
    const text = JSON.stringify({ contact });
    razorpay.mockImplementation(async () => Response.json({ choices: [{ message: { content: text }, finish_reason: "stop" }] }));
    expect(await limit()).toBe(200);
  });

  it("needs a session and a subscription", async () => {
    expect((await api.send("POST", "/subscription/cancel")).status).toBe(401);
    expect((await user.send("POST", "/subscription/cancel")).status).toBe(409);
  });
});
