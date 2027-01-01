import type { PaidPlan, PlanInfo, SubscriptionInfo } from "@leadlens/shared";
import { useEffect, useRef, useState } from "react";
import {
  accountCacheKey,
  beginAccountRead,
  commitAccountRead,
  commitPlansRead,
  getCachedAccount,
  getCachedPlans,
  invalidateAccountCache,
  setAccountCache,
} from "../core/account-cache";
import { resolvePlansViewState, waitForPlan, type SubscriptionLoadPhase } from "../core/live-plan";
import { FREE_SCANS } from "../core/plan-store";
import { formatPaise, openRazorpayCheckout, paymentsEnabled } from "../core/razorpay-checkout";
import { ApiError } from "../core/sync/api-client";
import { planStore, usePlan } from "../plan";
import { sync, useSyncStatus } from "../sync";
import { Icon } from "./Icon";

const FALLBACK_PLANS: PlanInfo[] = [
  { id: "free", name: "Free", scansPerMonth: 0, ocrScansPerMonth: 10, pricePaise: null },
  { id: "pro", name: "Pro", scansPerMonth: 200, ocrScansPerMonth: null, pricePaise: null },
  { id: "team", name: "Team", scansPerMonth: 1000, ocrScansPerMonth: null, pricePaise: null },
];

const PLAN_FEATURES: Record<PlanInfo["id"], string[]> = {
  free: [
    "QR codes, pasted text and typing without a limit",
    "Leads on this device, with CSV export",
    "Call, copy and save contacts",
    "No account needed",
  ],
  pro: [
    "Everything in Free, with cloud sync",
    "WhatsApp and email to leads, filled in for you",
    "AI card review, Hot, Warm and Cold ratings, pitch",
    "Cloud photo storage and visiting card",
    "Follow-up draft sequences",
  ],
  team: [
    "Everything in Pro",
    "Higher monthly AI scan quota, shared with team members",
    "A team you own, with invites and one shared list",
    "Your members scan and message without a limit",
  ],
};

const PLAN_RANK: Record<PlanInfo["id"], number> = { free: 0, pro: 1, team: 2 };
const dateFormat = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });

/** Pricing comparison, plan gating summary, and Razorpay checkout.js integration behind flag. */
export function PlansPanel() {
  const status = useSyncStatus();
  const planStatus = usePlan();
  const user = status?.user ?? null;
  const token = user && sync ? sync.getToken() : null;
  const cacheKey = accountCacheKey(user?.id, token);
  const isCheckoutEnabled = paymentsEnabled();
  const [plans, setPlans] = useState<PlanInfo[]>(() => getCachedPlans() ?? FALLBACK_PLANS);
  const [subscription, setSubscription] = useState<SubscriptionInfo | null>(
    () => getCachedAccount(cacheKey, "subscription") ?? null,
  );
  const [subPhase, setSubPhase] = useState<SubscriptionLoadPhase>(() => {
    if (!user || !sync) return "idle";
    if (!token) return "error";
    return getCachedAccount(cacheKey, "subscription") !== undefined ? "ready" : "loading";
  });
  const [subAttempt, setSubAttempt] = useState(0);
  const [busyPlan, setBusyPlan] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!sync) {
      setSubscription(null);
      setSubPhase("idle");
      return;
    }
    let active = true;
    const api = sync.getApi();
    const cachedPlans = getCachedPlans();
    if (cachedPlans) setPlans(cachedPlans);
    const plansSeq = beginAccountRead();
    api
      .getPlans()
      .then((loaded) => {
        if (commitPlansRead(loaded, plansSeq) && active) setPlans(loaded);
      })
      .catch(() => {
        // Keep cached or honest fallback placeholders when offline or API is not reachable.
      });
    if (!user) {
      setSubscription(null);
      setSubPhase("idle");
    } else if (!token) {
      setSubscription(null);
      setSubPhase("error");
    } else {
      const cachedSub = getCachedAccount(cacheKey, "subscription");
      if (cachedSub !== undefined) {
        setSubscription(cachedSub);
        setSubPhase("ready");
      } else {
        setSubscription(null);
        setSubPhase("loading");
      }
      const subSeq = beginAccountRead();
      api
        .getSubscription(token)
        .then((sub) => {
          const committed = commitAccountRead(cacheKey, "subscription", sub, subSeq);
          if (!active || !committed) return;
          setSubscription(sub);
          setSubPhase("ready");
        })
        .catch((err: unknown) => {
          if (!active) return;
          if (err instanceof ApiError && err.status === 401) {
            invalidateAccountCache(cacheKey, "subscription");
            setSubscription(null);
            setSubPhase("error");
            return;
          }
          if (getCachedAccount(cacheKey, "subscription") === undefined) {
            setSubscription(null);
            setSubPhase("error");
          }
        });
    }
    return () => {
      active = false;
    };
  }, [user?.id, token, cacheKey, subAttempt]);

  // Whatever the plan includes changes with it everywhere in the app.
  useEffect(() => {
    if (subscription) void planStore.refresh();
  }, [subscription?.plan, subscription?.status]);

  const planState = resolvePlansViewState({
    signedIn: Boolean(user && sync),
    subscriptionPlan: subscription?.plan ?? null,
    phase: subPhase,
  });
  const currentPlan = planState.currentPlan;

  async function buy(plan: PlanInfo) {
    setError("");
    setMessage("");
    if (!user || !sync) {
      setError("Sign in on the General tab before upgrading.");
      return;
    }
    if (!isCheckoutEnabled) {
      setError("Checkout is currently disabled. Set VITE_PAYMENTS_ENABLED=true when Razorpay keys are ready.");
      return;
    }
    const currentToken = sync.getToken();
    if (!currentToken) return;
    const currentKey = accountCacheKey(user.id, currentToken);
    setBusyPlan(plan.id);
    try {
      const checkout = await sync.getApi().startCheckout(currentToken, plan.id as PaidPlan);
      await openRazorpayCheckout(checkout, plan.name, user, {
        onSuccess: () => {
          if (sync?.getToken() === currentToken) {
            invalidateAccountCache(currentKey, "subscription");
            invalidateAccountCache(currentKey, "quota");
          }
          if (mountedRef.current) {
            setMessage("Payment received. Your plan activates as soon as Razorpay confirms it.");
            setBusyPlan(null);
          }
          if (sync?.getToken() !== currentToken) return;
          void waitForPlan(plan.id, async () => {
            if (!sync || sync.getToken() !== currentToken) return null;
            const refreshSeq = beginAccountRead();
            const sub = await sync.getApi().getSubscription(currentToken);
            if (sync.getToken() !== currentToken) return null;
            const committed = commitAccountRead(currentKey, "subscription", sub, refreshSeq);
            if (mountedRef.current && committed) {
              setSubscription(sub);
              setSubPhase("ready");
            }
            return sub.plan;
          }).then((isActive) => {
            if (!isActive) return;
            // Also when the user has gone on to another page.
            void planStore.refresh();
            if (mountedRef.current) setMessage(`Payment received. ${plan.name} is active.`);
          });
        },
        onDismiss: () => {
          if (mountedRef.current) setBusyPlan(null);
        },
      });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : err instanceof Error ? err.message : "Checkout failed.");
      setBusyPlan(null);
    }
  }

  async function changeSub(action: "cancel" | "resume") {
    const currentToken = sync?.getToken();
    if (!currentToken || !sync) return;
    const currentKey = accountCacheKey(user?.id, currentToken);
    setError("");
    setMessage("");
    setBusyPlan(action);
    try {
      const next =
        action === "cancel"
          ? await sync.getApi().cancelSubscription(currentToken)
          : await sync.getApi().resumeSubscription(currentToken);
      if (sync.getToken() !== currentToken) return;
      setAccountCache(currentKey, "subscription", next);
      invalidateAccountCache(currentKey, "quota");
      setSubscription(next);
      setSubPhase("ready");
      setMessage(action === "cancel" ? "Subscription set to cancel at period end." : "Subscription resumed.");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not update subscription.");
    } finally {
      setBusyPlan(null);
    }
  }

  async function scheduleDowngrade(plan: PaidPlan, planName: string) {
    const currentToken = sync?.getToken();
    if (!currentToken || !sync) return;
    const currentKey = accountCacheKey(user?.id, currentToken);
    setError("");
    setMessage("");
    setBusyPlan(plan);
    try {
      const next = await sync.getApi().downgradeSubscription(currentToken, plan);
      if (sync.getToken() !== currentToken) return;
      setAccountCache(currentKey, "subscription", next);
      invalidateAccountCache(currentKey, "quota");
      setSubscription(next);
      setSubPhase("ready");
      setMessage(`Your plan will switch to ${planName} when the current period ends.`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not schedule downgrade.");
    } finally {
      setBusyPlan(null);
    }
  }

  return (
    <div className="space-y-5">
      <div className="stat-hero flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <p className="text-[0.75rem] font-bold tracking-[0.04em] text-stat-hero-muted uppercase">
            Current plan
          </p>
          {planState.isLoading ? (
            <div className="mt-2 h-8 w-24 animate-pulse rounded-xl bg-white/10" aria-label="Loading current plan" />
          ) : planState.isUnavailable ? (
            <div className="flex flex-wrap items-center gap-3">
              <p className="font-heading text-[1.5rem] leading-none font-extrabold text-stat-hero-ink">
                Unavailable
              </p>
              <button
                type="button"
                className="card-button min-h-9 px-3 text-xs"
                onClick={() => setSubAttempt((n) => n + 1)}
              >
                Retry
              </button>
            </div>
          ) : (
            <p className="font-heading text-[2rem] leading-none font-extrabold text-lime-frame capitalize">
              {currentPlan}
            </p>
          )}
          {subscription?.periodEnd ? (
            <p className="text-[0.8125rem] text-stat-hero-muted">
              {subscription.status === "canceling" ? "Ends on " : "Current period until "}
              {dateFormat.format(new Date(subscription.periodEnd))}
            </p>
          ) : (
            currentPlan === "free" &&
            planStatus.scans.limit !== null && (
              <p className="text-[0.8125rem] text-stat-hero-muted">
                {Math.max(0, planStatus.scans.limit - planStatus.scans.used)} of {planStatus.scans.limit} free scans left · Resets{" "}
                {dateFormat.format(new Date(planStatus.scans.resetsAt))}
              </p>
            )
          )}
        </div>
        {subscription?.status === "active" && (
          <button
            type="button"
            className="card-button min-h-11 px-4 text-xs"
            disabled={busyPlan !== null}
            onClick={() => changeSub("cancel")}
          >
            Cancel plan
          </button>
        )}
        {subscription?.status === "canceling" && (
          <button
            type="button"
            className="btn btn-primary min-h-11 px-4 text-xs"
            disabled={busyPlan !== null}
            onClick={() => changeSub("resume")}
          >
            Resume plan
          </button>
        )}
      </div>

      {!isCheckoutEnabled && (
        <div className="panel flex items-start gap-3 border-warning/35 bg-warning/8">
          <Icon name="creditCard" className="mt-0.5 size-5 text-warning" strokeWidth={2} />
          <p className="text-[0.875rem] leading-relaxed text-text">
            Online checkout is currently turned off while prices and monthly scan limits are finalized.
          </p>
        </div>
      )}

      {message && (
        <p role="status" className="rounded-[18px] border border-success/35 bg-success/10 px-4 py-3 text-sm font-semibold text-success">
          {message}
        </p>
      )}
      {error && (
        <p role="alert" className="rounded-[18px] border border-danger/35 bg-danger/10 px-4 py-3 text-sm font-semibold text-danger">
          {error}
        </p>
      )}

      <div className="grid gap-3.5">
        {plans.map((plan) => {
          const isCurrent = currentPlan === plan.id;
          const isScheduledNext = subscription?.nextPlan === plan.id;
          const isDowngrade =
            plan.id !== "free" &&
            currentPlan !== null &&
            (subscription?.status === "active" || subscription?.status === "canceling") &&
            PLAN_RANK[plan.id] < PLAN_RANK[currentPlan];
          const canDowngrade =
            isDowngrade && !isScheduledNext && planState.isPlanKnown && Boolean(user) && Boolean(sync);
          const canBuy =
            plan.id !== "free" &&
            !isDowngrade &&
            planState.isPlanKnown &&
            plan.pricePaise !== null &&
            isCheckoutEnabled &&
            Boolean(user) &&
            Boolean(sync);
          return (
            <section
              key={plan.id}
              className={`panel space-y-4 ${isCurrent ? "border-accent/60" : ""}`}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-[1.25rem]">{plan.name}</h2>
                    {isCurrent && (
                      <span className="chip border-accent bg-accent text-on-accent">Current</span>
                    )}
                    {isScheduledNext && !isCurrent && (
                      <span className="chip border-warning/45 bg-warning/12 text-warning">Scheduled</span>
                    )}
                  </div>
                  <p className="mt-1 text-[0.875rem] font-medium text-muted">
                    {plan.id === "free" ? `${plan.ocrScansPerMonth ?? FREE_SCANS} card scans / month` : "Unlimited card scans"}
                    {plan.scansPerMonth > 0 && `, ${plan.scansPerMonth.toLocaleString("en-IN")} with AI`}
                  </p>
                </div>
                <p className="font-heading text-[1.375rem] font-extrabold whitespace-nowrap text-text tabular-nums">
                  {plan.id === "free" ? "₹0" : formatPaise(plan.pricePaise)}
                </p>
              </div>

              <ul className="space-y-1.5 text-[0.875rem] text-body">
                {PLAN_FEATURES[plan.id].map((item) => (
                  <li key={item} className="flex items-start gap-2">
                    <Icon name="check" className="mt-0.5 size-4 text-accent-text" strokeWidth={2.4} />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>

              {plan.id !== "free" && !isCurrent && isDowngrade && (
                <button
                  type="button"
                  className="btn w-full"
                  disabled={!canDowngrade || busyPlan !== null}
                  onClick={() => scheduleDowngrade(plan.id as PaidPlan, plan.name)}
                >
                  {busyPlan === plan.id
                    ? "Updating plan"
                    : isScheduledNext
                      ? "Starts next period"
                      : `Switch to ${plan.name}`}
                </button>
              )}

              {plan.id !== "free" && !isCurrent && !isDowngrade && (
                <button
                  type="button"
                  className="btn btn-primary w-full"
                  disabled={!canBuy || busyPlan !== null}
                  onClick={() => buy(plan)}
                >
                  {busyPlan === plan.id
                    ? "Opening checkout"
                    : !sync
                      ? "Accounts disabled"
                      : !user
                        ? "Sign in to upgrade"
                        : planState.isLoading
                          ? "Checking plan"
                          : planState.isUnavailable
                            ? "Plan unavailable"
                            : plan.pricePaise === null
                              ? "Pricing TBD"
                              : !isCheckoutEnabled
                                ? "Checkout disabled"
                                : `Upgrade to ${plan.name}`}
                </button>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
