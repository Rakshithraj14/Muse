import type { Checkout } from "@leadlens/shared";
import { paidPlanSchema } from "@leadlens/shared/schemas";
import { signedIn } from "../auth/session";
import { listPlans } from "../billing/entitlement";
import { listBillingHistory } from "../billing/history";
import { createOrder, isSignedByRazorpay, paymentEventSchema, razorpayKeyId, refundEventSchema } from "../billing/razorpay";
import {
  applyPayment, applyRefund, changeSubscription, describeSubscription, findSubscription, saveOrder,
} from "../billing/store";
import { cancel, checkPurchase, downgrade, resume } from "../billing/subscription";
import { HttpError, json, parse, parseJson, readBody, readText } from "../http";
import type { Route } from "../router";

const CURRENCY = "INR";
/** Razorpay sends both for one payment. Either is enough, and only the first one counts. */
const PAYMENT_EVENTS = ["order.paid", "payment.captured"];
/** `refund.created` comes before the money has moved, and `refund.failed` means it never did. */
const REFUND_EVENT = "refund.processed";

export const billingRoutes: Route[] = [
  {
    method: "GET",
    path: "/subscription",
    handler: signedIn(async ({ env }, user) => json(await describeSubscription(env.DB, user.id))),
  },
  {
    method: "GET",
    path: "/billing/history",
    handler: signedIn(async ({ env }, user) => json(await listBillingHistory(env.DB, user.id))),
  },
  {
    // Makes an order for one month. The plan starts when Razorpay reports the payment.
    method: "POST",
    path: "/subscription/checkout",
    handler: signedIn(async ({ request, env }, user) => {
      const { plan } = await readBody(request, paidPlanSchema);
      const amountPaise = (await listPlans(env.DB)).find(({ id }) => id === plan)?.pricePaise;
      if (!amountPaise) throw new HttpError(409, "not_for_sale", "This plan cannot be bought yet.");
      const { state } = await findSubscription(env.DB, user.id);
      checkPurchase(state, plan, new Date().toISOString());
      const keyId = razorpayKeyId(env);
      if (!keyId) {
        console.error("Payments are off: RAZORPAY_KEY_ID or RAZORPAY_KEY_SECRET is not set.");
        throw new HttpError(503, "payments_unavailable", "Payments are not available yet.");
      }
      const receipt = crypto.randomUUID();
      const orderId = await createOrder(env, { amountPaise, currency: CURRENCY, receipt });
      // If this fails, the app never learns of the order, so nobody can pay it.
      await saveOrder(env.DB, { id: orderId, userId: user.id, plan, amountPaise, currency: CURRENCY });
      return json({ orderId, amountPaise, currency: CURRENCY, keyId } satisfies Checkout, { status: 201 });
    }),
  },
  {
    method: "POST",
    path: "/subscription/downgrade",
    handler: signedIn(async ({ request, env }, user) => {
      const { plan } = await readBody(request, paidPlanSchema);
      await changeSubscription(env.DB, user.id, (state, now) => downgrade(state, plan, now));
      return json(await describeSubscription(env.DB, user.id));
    }),
  },
  {
    method: "POST",
    path: "/subscription/cancel",
    handler: signedIn(async ({ env }, user) => {
      await changeSubscription(env.DB, user.id, cancel);
      return json(await describeSubscription(env.DB, user.id));
    }),
  },
  {
    method: "POST",
    path: "/subscription/resume",
    handler: signedIn(async ({ env }, user) => {
      await changeSubscription(env.DB, user.id, resume);
      return json(await describeSubscription(env.DB, user.id));
    }),
  },
  {
    // Any answer but 2xx makes Razorpay send the event again, so 503 while the database is down
    // is right. Events that can never be applied are logged and accepted.
    method: "POST",
    path: "/webhooks/razorpay",
    handler: async ({ request, env }) => {
      const secret = env.RAZORPAY_WEBHOOK_SECRET;
      if (!secret) throw new Error("RAZORPAY_WEBHOOK_SECRET is not set.");
      const body = await readText(request);
      if (!(await isSignedByRazorpay(body, request.headers.get("X-Razorpay-Signature"), secret))) {
        console.warn("A webhook with a wrong signature was refused.");
        throw new HttpError(401, "invalid_signature", "The signature is not valid.");
      }
      const event = parseJson(body) as { event?: unknown } | null;
      if (typeof event?.event === "string" && PAYMENT_EVENTS.includes(event.event)) {
        const { payload } = parse(paymentEventSchema, event);
        await applyPayment(env.DB, payload.payment.entity);
      } else if (event?.event === REFUND_EVENT) {
        const refund = refundEventSchema.safeParse(event);
        if (refund.success) await applyRefund(env.DB, refund.data.payload.refund.entity);
        else console.error("A refund is not applied: the event is malformed.", refund.error.issues);
      } else {
        console.warn(`Razorpay event ignored: ${String(event?.event)}`);
      }
      return json({ received: true });
    },
  },
];
