import type { CompanyProfile, CompanyProfileDraft, Plan, ScanQuota } from "@leadlens/shared";
import { companyProfileLookupSchema, companyProfileSchema } from "@leadlens/shared/schemas";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  accountCacheKey,
  beginAccountRead,
  commitAccountRead,
  getCachedAccount,
  invalidateAccountCache,
  setAccountCache,
} from "../core/account-cache";
import {
  applyCompanyProfileDraft,
  companyProfileDraftNote,
  describeProfileLookupError,
  quotaUsageSummary,
} from "../core/company-profile-draft";
import { ApiError } from "../core/sync/api-client";
import { sync, useSyncStatus } from "../sync";
import { BrandColorPicker } from "./BrandColorPicker";
import { Icon } from "./Icon";

const EMPTY_PROFILE: CompanyProfile = { company: "", offering: "", idealCustomer: "" };
const resetFormat = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });

const CONFIDENCE_STYLE: Record<CompanyProfileDraft["confidence"], { label: string; className: string }> = {
  high: {
    label: "High confidence",
    className: "border-success/40 bg-success/12 text-success",
  },
  medium: {
    label: "Medium confidence",
    className: "border-warning/45 bg-warning/12 text-warning",
  },
  low: {
    label: "Low confidence",
    className: "border-danger/40 bg-danger/10 text-danger",
  },
};

/** Company profile form and monthly AI scan quota meter. */
export function CompanyProfilePanel() {
  const status = useSyncStatus();
  const user = status?.user ?? null;
  const token = user && sync ? sync.getToken() : null;
  const cacheKey = accountCacheKey(user?.id, token);
  const [profile, setProfile] = useState<CompanyProfile>(
    () => getCachedAccount(cacheKey, "companyProfile") ?? EMPTY_PROFILE,
  );
  const [quota, setQuota] = useState<ScanQuota | null>(
    () => getCachedAccount(cacheKey, "quota") ?? null,
  );
  const [activePlan, setActivePlan] = useState<Plan | null>(
    () => getCachedAccount(cacheKey, "subscription")?.plan ?? null,
  );
  const [phase, setPhase] = useState<"loading" | "ready" | "saving" | "error">(() =>
    getCachedAccount(cacheKey, "companyProfile") !== undefined &&
    getCachedAccount(cacheKey, "quota") !== undefined
      ? "ready"
      : "loading",
  );
  const [loadError, setLoadError] = useState("");
  const [saveMessage, setSaveMessage] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<keyof CompanyProfile, string>>>({});
  const [attempt, setAttempt] = useState(0);
  const dirtyRef = useRef(false);
  const prevKeyRef = useRef<string | null>(cacheKey);

  const [isFilling, setIsFilling] = useState(false);
  const [website, setWebsite] = useState("");
  const [websiteError, setWebsiteError] = useState("");
  const [draft, setDraft] = useState<CompanyProfileDraft | null>(null);
  const [fillError, setFillError] = useState<{ message: string; showPlansLink: boolean } | null>(null);
  const [fillRevision, setFillRevision] = useState(0);

  useEffect(() => {
    const keyChanged = prevKeyRef.current !== cacheKey;
    prevKeyRef.current = cacheKey;
    if (keyChanged) dirtyRef.current = false;

    if (!user || !sync) {
      setActivePlan(null);
      return;
    }
    if (!token) {
      setActivePlan(null);
      setLoadError("Your session expired. Sign in again on the General tab.");
      setPhase("error");
      return;
    }
    let active = true;
    const cachedProfile = getCachedAccount(cacheKey, "companyProfile");
    const cachedQuota = getCachedAccount(cacheKey, "quota");
    const cachedSub = getCachedAccount(cacheKey, "subscription");

    if (cachedProfile !== undefined && cachedQuota !== undefined) {
      if (keyChanged || !dirtyRef.current) setProfile(cachedProfile ?? EMPTY_PROFILE);
      setQuota(cachedQuota);
      setPhase("ready");
    } else {
      if (keyChanged) {
        setProfile(cachedProfile ?? EMPTY_PROFILE);
        setQuota(cachedQuota ?? null);
      }
      setPhase("loading");
    }
    setActivePlan(cachedSub?.plan ?? null);
    setLoadError("");

    const api = sync.getApi();
    const profileSeq = beginAccountRead();
    const quotaSeq = beginAccountRead();
    Promise.all([api.getCompanyProfile(token), api.getScanQuota(token)])
      .then(([loadedProfile, loadedQuota]) => {
        const committedProfile = commitAccountRead(
          cacheKey,
          "companyProfile",
          loadedProfile,
          profileSeq,
        );
        const committedQuota = commitAccountRead(cacheKey, "quota", loadedQuota, quotaSeq);
        if (!active) return;
        if (committedProfile && !dirtyRef.current) setProfile(loadedProfile ?? EMPTY_PROFILE);
        if (committedQuota) setQuota(loadedQuota);
        setPhase("ready");
      })
      .catch((error: unknown) => {
        if (!active) return;
        if (error instanceof ApiError && error.status === 401) {
          invalidateAccountCache(cacheKey, "companyProfile");
          invalidateAccountCache(cacheKey, "quota");
          setLoadError(error.message);
          setPhase("error");
          return;
        }
        if (
          getCachedAccount(cacheKey, "companyProfile") === undefined ||
          getCachedAccount(cacheKey, "quota") === undefined
        ) {
          setLoadError(
            error instanceof ApiError ? error.message : "Could not load your AI profile. Check your connection.",
          );
          setPhase("error");
        }
      });

    const subSeq = beginAccountRead();
    api
      .getSubscription(token)
      .then((subscription) => {
        const committed = commitAccountRead(cacheKey, "subscription", subscription, subSeq);
        if (!active || !committed) return;
        setActivePlan(subscription.plan);
      })
      .catch((error: unknown) => {
        if (!active) return;
        if (error instanceof ApiError && error.status === 401) {
          invalidateAccountCache(cacheKey, "subscription");
          setActivePlan(null);
          return;
        }
        if (getCachedAccount(cacheKey, "subscription") === undefined) {
          setActivePlan(null);
        }
      });
    return () => {
      active = false;
    };
  }, [user?.id, token, cacheKey, attempt]);

  if (!user) {
    return (
      <section className="panel space-y-3">
        <div className="flex items-center gap-3">
          <span className="avatar-tile size-11">
            <Icon name="sparkles" className="size-5" strokeWidth={2} />
          </span>
          <div>
            <h2>AI review &amp; scoring</h2>
            <p className="text-[0.875rem] text-muted">Available with a signed-in paid account</p>
          </div>
        </div>
        <p className="text-[0.9375rem] leading-relaxed text-body">
          {sync
            ? "Sign in on the General tab to save what your company sells, view remaining AI scans, and score cards as Hot, Warm or Cold with tailored follow-up pitches."
            : "Accounts are turned off on this build. When enabled, you can save what your company sells, track remaining AI scans, and score cards as Hot, Warm or Cold with tailored follow-up pitches."}
        </p>
        <div className="flex flex-wrap gap-2.5 pt-1">
          <a href="#/plans" className="btn btn-primary min-h-11 px-4 text-sm">
            Compare plans
          </a>
        </div>
      </section>
    );
  }

  async function fillWithAi() {
    setSaveMessage("");
    setFillError(null);
    setWebsiteError("");
    const parsed = companyProfileLookupSchema.safeParse({
      company: profile.company,
      website,
    });
    if (!parsed.success) {
      let nextCompanyError: string | undefined;
      let nextWebsiteError = "";
      for (const issue of parsed.error.issues) {
        if (issue.path[0] === "website" && !nextWebsiteError) {
          nextWebsiteError = issue.message;
        } else if (issue.path[0] === "company" && !nextCompanyError) {
          nextCompanyError = issue.message;
        }
      }
      if (nextCompanyError) {
        setFieldErrors((prev) => ({ ...prev, company: nextCompanyError }));
      }
      if (nextWebsiteError) setWebsiteError(nextWebsiteError);
      return;
    }
    const currentToken = sync?.getToken();
    if (!currentToken || !sync) {
      setFillError({
        message: "Your session expired. Sign in again on the General tab.",
        showPlansLink: false,
      });
      return;
    }
    const currentKey = accountCacheKey(user?.id, currentToken);

    setFieldErrors((prev) => ({ ...prev, company: undefined, offering: undefined }));
    setIsFilling(true);
    try {
      const result = await sync
        .getApi()
        .fetchCompanyProfile(currentToken, parsed.data.company, parsed.data.website);
      if (sync.getToken() !== currentToken) return;
      dirtyRef.current = true;
      setAccountCache(currentKey, "quota", result.quota);
      setProfile((current) => applyCompanyProfileDraft(current, result.draft));
      setQuota(result.quota);
      setDraft(result.draft);
      setFillRevision((n) => n + 1);
    } catch (error) {
      if (error instanceof ApiError && error.code === "blocked_website") {
        setWebsiteError(error.message);
      } else {
        setFillError(describeProfileLookupError(error));
      }
    } finally {
      setIsFilling(false);
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setSaveMessage("");
    setLoadError("");
    const parsed = companyProfileSchema.safeParse(profile);
    if (!parsed.success) {
      const next: Partial<Record<keyof CompanyProfile, string>> = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path[0] as keyof CompanyProfile | undefined;
        if (key && !next[key]) next[key] = issue.message;
      }
      setFieldErrors(next);
      return;
    }
    const currentToken = sync?.getToken();
    if (!currentToken || !sync) return;
    const currentKey = accountCacheKey(user?.id, currentToken);
    setFieldErrors({});
    setPhase("saving");
    try {
      const saved = await sync.getApi().saveCompanyProfile(currentToken, parsed.data);
      if (sync.getToken() !== currentToken) return;
      setAccountCache(currentKey, "companyProfile", saved);
      dirtyRef.current = false;
      setProfile(saved);
      setDraft(null);
      setFillError(null);
      setSaveMessage("Company profile saved. New AI scans will score leads against it.");
      setPhase("ready");
    } catch (error) {
      setLoadError(error instanceof ApiError ? error.message : "Could not save your profile. Try again.");
      setPhase("ready");
    }
  }

  const remaining = quota ? Math.max(0, quota.limit - quota.used) : 0;
  const usedPercent = quota && quota.limit > 0 ? Math.min(100, Math.round((quota.used / quota.limit) * 100)) : 0;
  const isPaidPlan = quota ? quota.limit > 0 : true;
  const hasQuotaLeft = quota ? quota.used < quota.limit : true;
  const draftNote = draft ? companyProfileDraftNote(draft) : "";
  const isLowConfidence = draft?.confidence === "low";
  const hasFilledOffering = Boolean(draft?.what_they_sell);
  const hasFilledCustomer = Boolean(draft?.ideal_customer);

  return (
    <div className="space-y-5">
      <section className="stat-hero space-y-3.5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-[0.75rem] font-bold tracking-[0.04em] text-stat-hero-muted uppercase">
              {quota?.shared ? "Team AI scans remaining" : "AI scans remaining"}
            </p>
            {phase === "loading" ? (
              <div className="mt-2 h-12 w-28 animate-pulse rounded-xl bg-white/10" />
            ) : (
              <div className="mt-2 flex items-baseline gap-1.5">
                <span className="numeral text-[3rem] text-lime-frame">{remaining}</span>
                <span className="numeral text-[1.5rem] text-stat-hero-muted">
                  /{quota?.limit ?? 0}
                </span>
              </div>
            )}
          </div>
          {quota && quota.limit === 0 ? (
            <a href="#/plans" className="btn btn-primary min-h-11 px-4 text-xs">
              Upgrade
            </a>
          ) : (
            quota && (
              <span className="chip border-white/15 bg-white/10 text-stat-hero-ink">
                Resets {resetFormat.format(new Date(quota.resetsAt))}
              </span>
            )
          )}
        </div>
        {quota && quota.limit > 0 && (
          <div className="space-y-1.5">
            <div className="h-2.5 overflow-hidden rounded-full bg-white/12">
              <div
                className="h-full rounded-full bg-lime-frame transition-[width] duration-300"
                style={{ width: `${usedPercent}%` }}
              />
            </div>
            <p className="text-[0.8125rem] text-stat-hero-muted">
              {quotaUsageSummary(quota, activePlan, user.plan)}
            </p>
          </div>
        )}
        {quota && quota.limit === 0 && (
          <p className="text-[0.875rem] leading-relaxed text-stat-hero-muted">
            On-device OCR stays free forever. Upgrade to Pro or Team for monthly AI card review and scoring.
          </p>
        )}
      </section>

      {phase === "error" && (
        <div role="alert" className="panel space-y-3 border-danger/35 bg-danger/8">
          <p className="text-[0.9375rem] font-semibold text-danger">{loadError}</p>
          <button type="button" className="btn min-h-11 px-4 text-sm" onClick={() => setAttempt(attempt + 1)}>
            Try again
          </button>
        </div>
      )}

      <form onSubmit={save} noValidate className="panel space-y-4">
        <div className="space-y-1">
          <h2>Company profile</h2>
          <p className="text-[0.875rem] text-muted">
            AI scans compare each card against what you sell to score fit and draft a pitch.
          </p>
        </div>

        <div>
          <label htmlFor="company-profile-name" className="label">
            Company name
          </label>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <input
              id="company-profile-name"
              className={`field min-w-[10rem] flex-1 ${fieldErrors.company ? "border-danger" : ""}`}
              value={profile.company}
              aria-invalid={Boolean(fieldErrors.company)}
              placeholder="Northline Textiles"
              onChange={(event) => {
                dirtyRef.current = true;
                setProfile((p) => ({ ...p, company: event.target.value }));
                setFieldErrors((e) => ({ ...e, company: undefined }));
                setFillError(null);
                setSaveMessage("");
              }}
            />
            <button
              type="button"
              className="btn min-h-12 shrink-0 gap-1.5 border-accent/55 bg-accent-soft px-3.5 text-[0.8125rem] font-bold text-accent-text hover:border-accent hover:bg-accent/25 sm:px-4 sm:text-[0.875rem]"
              aria-busy={isFilling}
              disabled={isFilling || phase === "loading" || phase === "saving" || !isPaidPlan || !hasQuotaLeft}
              onClick={fillWithAi}
            >
              <Icon
                name="sparkles"
                className={`size-4 ${isFilling ? "animate-pulse" : ""}`}
                strokeWidth={2.2}
              />
              {isFilling ? "Filling..." : "Fill with AI"}
            </button>
          </div>
          {fieldErrors.company && (
            <p className="mt-1.5 text-[0.8125rem] font-semibold text-danger">{fieldErrors.company}</p>
          )}
        </div>

        <div>
          <label htmlFor="company-profile-website" className="label">
            Website (optional)
          </label>
          <input
            id="company-profile-website"
            type="url"
            inputMode="url"
            autoComplete="url"
            className={`field mt-1.5 ${websiteError ? "border-danger" : ""}`}
            value={website}
            aria-invalid={Boolean(websiteError)}
            aria-describedby={websiteError ? "company-profile-website-error" : "company-profile-website-hint"}
            placeholder="https://www.example.com"
            onChange={(event) => {
              setWebsite(event.target.value);
              setWebsiteError("");
              setFillError(null);
              setSaveMessage("");
            }}
          />
          {websiteError ? (
            <p id="company-profile-website-error" role="alert" className="mt-1.5 text-[0.8125rem] font-semibold text-danger">
              {websiteError}
            </p>
          ) : (
            <p id="company-profile-website-hint" className="mt-1.5 text-[0.8125rem] text-muted">
              Used when filling with AI to ground the draft in your homepage. Requires https://.
            </p>
          )}
          {quota && !isPaidPlan && (
            <p className="mt-1.5 text-[0.8125rem] text-muted">
              Fill with AI is part of the paid plans.{" "}
              <a href="#/plans" className="font-bold text-accent-text underline underline-offset-2">
                Upgrade
              </a>
            </p>
          )}
          {quota && isPaidPlan && !hasQuotaLeft && (
            <p className="mt-1.5 text-[0.8125rem] text-muted">
              Monthly AI quota reached. You can still edit and save your profile manually.
            </p>
          )}
          {fillError && (
            <div
              role="alert"
              className="fade mt-2.5 flex items-start gap-2 rounded-[18px] border border-danger/35 bg-danger/8 px-3.5 py-2.5 text-[0.8125rem] font-semibold text-danger"
            >
              <Icon name="alertCircle" className="mt-0.5 size-4 shrink-0" strokeWidth={2.2} />
              <div className="space-y-1">
                <p>{fillError.message}</p>
                {fillError.showPlansLink && (
                  <a href="#/plans" className="inline-block font-bold underline underline-offset-2">
                    Compare plans
                  </a>
                )}
              </div>
            </div>
          )}
        </div>

        {draft && (
          <div
            role="status"
            aria-live="polite"
            className={`fade space-y-2.5 rounded-[18px] border px-4 py-3 ${
              isLowConfidence
                ? "border-warning/45 bg-warning/10"
                : "border-accent/40 bg-accent-soft"
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`chip ${CONFIDENCE_STYLE[draft.confidence].className}`}>
                  {isLowConfidence && <Icon name="alertCircle" className="size-3.5" strokeWidth={2.2} />}
                  {CONFIDENCE_STYLE[draft.confidence].label}
                </span>
                <span className="text-[0.8125rem] font-bold text-text">
                  {isLowConfidence ? "Could not verify details" : "Review and edit before saving"}
                </span>
              </div>
              <button
                type="button"
                className="icon-btn -mt-2 -mr-2"
                aria-label="Dismiss AI draft note"
                onClick={() => setDraft(null)}
              >
                <Icon name="x" className="size-4" strokeWidth={2} />
              </button>
            </div>
            {draftNote && (
              <p className="text-[0.8125rem] leading-relaxed text-body">{draftNote}</p>
            )}
            {draft.industries.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-0.5" aria-label="Suggested industries">
                {draft.industries.map((industry) => (
                  <span
                    key={industry}
                    className="chip border-hairline bg-panel text-[0.75rem] font-semibold text-body"
                  >
                    {industry}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        <div>
          <label className="label">
            What you sell
            <textarea
              key={hasFilledOffering ? `offering-${fillRevision}` : "offering"}
              className={`field min-h-24 resize-y ${fieldErrors.offering ? "border-danger" : ""} ${
                hasFilledOffering ? "field-materialize-input" : ""
              }`}
              value={profile.offering}
              aria-invalid={Boolean(fieldErrors.offering)}
              placeholder="Organic woven fabrics for apparel brands and hospitality buyers."
              onChange={(event) => {
                dirtyRef.current = true;
                setProfile((p) => ({ ...p, offering: event.target.value }));
                setFieldErrors((e) => ({ ...e, offering: undefined }));
                setSaveMessage("");
              }}
            />
          </label>
          {fieldErrors.offering && (
            <p className="mt-1.5 text-[0.8125rem] font-semibold text-danger">{fieldErrors.offering}</p>
          )}
        </div>

        <div>
          <label className="label">
            Ideal customer (optional)
            <textarea
              key={hasFilledCustomer ? `customer-${fillRevision}` : "customer"}
              className={`field min-h-20 resize-y ${hasFilledCustomer ? "field-materialize-input" : ""}`}
              value={profile.idealCustomer}
              placeholder="Procurement leads, brand founders and export buyers."
              onChange={(event) => {
                dirtyRef.current = true;
                setProfile((p) => ({ ...p, idealCustomer: event.target.value }));
                setSaveMessage("");
              }}
            />
          </label>
        </div>

        <div className="rounded-[20px] border border-hairline bg-panel-subtle p-4">
          <BrandColorPicker
            label="Company brand colour"
            value={profile.brandColor ?? ""}
            error={fieldErrors.brandColor}
            hint="Used automatically on your e-visiting card unless overridden in the Card tab."
            onChange={(hex) => {
              dirtyRef.current = true;
              setProfile((p) => ({ ...p, brandColor: hex || undefined }));
              setFieldErrors((e) => ({ ...e, brandColor: undefined }));
              setSaveMessage("");
            }}
          />
        </div>

        {saveMessage && (
          <p role="status" className="text-[0.875rem] font-semibold text-success">
            {saveMessage}
          </p>
        )}
        {loadError && phase !== "error" && (
          <p role="alert" className="text-[0.875rem] font-semibold text-danger">
            {loadError}
          </p>
        )}

        <button
          type="submit"
          className="btn btn-primary w-full"
          disabled={phase === "saving" || phase === "loading" || isFilling}
        >
          <Icon name="check" className="size-4.5" strokeWidth={2.2} />
          {phase === "saving" ? "Saving profile" : "Save company profile"}
        </button>
      </form>
    </div>
  );
}
