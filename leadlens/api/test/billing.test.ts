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
    Object.assign(api.env, { GEMINI_API_KEY: "k", GEMINI_MODEL: "m" });
    expect(await limit()).toBe(0);
    await buy("pro");
    const contact = { name: "A", phone: "", email: "", company: "", website: "" };
    const text = JSON.stringify({ contact, score: null });
    razorpay.mockImplementation(async () => Response.json({ candidates: [{ content: { parts: [{ text }] } }] }));
    expect(await limit()).toBe(200);
  });

  it("needs a session and a subscription", async () => {
    expect((await api.send("POST", "/subscription/cancel")).status).toBe(401);
    expect((await user.send("POST", "/subscription/cancel")).status).toBe(409);
  });
});
