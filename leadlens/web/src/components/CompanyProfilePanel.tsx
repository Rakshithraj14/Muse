import type { CompanyProfile, ScanQuota } from "@leadlens/shared";
import { companyProfileSchema } from "@leadlens/shared/schemas";
import { useEffect, useState, type FormEvent } from "react";
import { ApiError } from "../core/sync/api-client";
import { sync, useSyncStatus } from "../sync";
import { Icon } from "./Icon";

const EMPTY_PROFILE: CompanyProfile = { company: "", offering: "", idealCustomer: "" };
const resetFormat = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });

/** Company profile form and monthly AI scan quota meter. */
export function CompanyProfilePanel() {
  const status = useSyncStatus();
  const user = status?.user ?? null;
  const [profile, setProfile] = useState<CompanyProfile>(EMPTY_PROFILE);
  const [quota, setQuota] = useState<ScanQuota | null>(null);
  const [phase, setPhase] = useState<"loading" | "ready" | "saving" | "error">("loading");
  const [loadError, setLoadError] = useState("");
  const [saveMessage, setSaveMessage] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<keyof CompanyProfile, string>>>({});
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!user || !sync) return;
    const token = sync.getToken();
    if (!token) {
      setLoadError("Your session expired. Sign in again on the General tab.");
      setPhase("error");
      return;
    }
    let active = true;
    setPhase("loading");
    setLoadError("");
    Promise.all([sync.getApi().getCompanyProfile(token), sync.getApi().getScanQuota(token)])
      .then(([loadedProfile, loadedQuota]) => {
        if (!active) return;
        setProfile(loadedProfile ?? EMPTY_PROFILE);
        setQuota(loadedQuota);
        setPhase("ready");
      })
      .catch((error: unknown) => {
        if (!active) return;
        setLoadError(
          error instanceof ApiError ? error.message : "Could not load your AI profile. Check your connection.",
        );
        setPhase("error");
      });
    return () => {
      active = false;
    };
  }, [user?.id, attempt]);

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
    const token = sync?.getToken();
    if (!token || !sync) return;
    setFieldErrors({});
    setPhase("saving");
    try {
      const saved = await sync.getApi().saveCompanyProfile(token, parsed.data);
      setProfile(saved);
      setSaveMessage("Company profile saved. New AI scans will score leads against it.");
      setPhase("ready");
    } catch (error) {
      setLoadError(error instanceof ApiError ? error.message : "Could not save your profile. Try again.");
      setPhase("ready");
    }
  }

  const remaining = quota ? Math.max(0, quota.limit - quota.used) : 0;
  const usedPercent = quota && quota.limit > 0 ? Math.min(100, Math.round((quota.used / quota.limit) * 100)) : 0;

  return (
    <div className="space-y-5">
      <section className="stat-hero space-y-3.5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-[0.75rem] font-bold tracking-[0.04em] text-stat-hero-muted uppercase">
              AI scans remaining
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
              {quota.used} used this month on the {user.plan} plan.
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
          <label className="label">
            Company name
            <input
              className={`field ${fieldErrors.company ? "border-danger" : ""}`}
              value={profile.company}
              aria-invalid={Boolean(fieldErrors.company)}
              placeholder="Northline Textiles"
              onChange={(event) => {
                setProfile((p) => ({ ...p, company: event.target.value }));
                setFieldErrors((e) => ({ ...e, company: undefined }));
              }}
            />
          </label>
          {fieldErrors.company && (
            <p className="mt-1.5 text-[0.8125rem] font-semibold text-danger">{fieldErrors.company}</p>
          )}
        </div>

        <div>
          <label className="label">
            What you sell
            <textarea
              className={`field min-h-24 resize-y ${fieldErrors.offering ? "border-danger" : ""}`}
              value={profile.offering}
              aria-invalid={Boolean(fieldErrors.offering)}
              placeholder="Organic woven fabrics for apparel brands and hospitality buyers."
              onChange={(event) => {
                setProfile((p) => ({ ...p, offering: event.target.value }));
                setFieldErrors((e) => ({ ...e, offering: undefined }));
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
              className="field min-h-20 resize-y"
              value={profile.idealCustomer}
              placeholder="Procurement leads, brand founders and export buyers."
              onChange={(event) => setProfile((p) => ({ ...p, idealCustomer: event.target.value }))}
            />
          </label>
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

        <button type="submit" className="btn btn-primary w-full" disabled={phase === "saving" || phase === "loading"}>
          <Icon name="check" className="size-4.5" strokeWidth={2.2} />
          {phase === "saving" ? "Saving profile" : "Save company profile"}
        </button>
      </form>
    </div>
  );
}
