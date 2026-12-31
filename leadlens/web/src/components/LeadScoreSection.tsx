import type { Lead, ScanQuota } from "@leadlens/shared";
import { useEffect, useRef, useState } from "react";
import { accountCacheKey, setAccountCache } from "../core/account-cache";
import {
  describeScoreLeadError,
  getLeadScore,
  isScoreStale,
  RATING_LABELS,
  RATING_STYLE,
  type ScoreLeadErrorView,
} from "../core/lead-score";
import { createId } from "../core/local-list";
import { leadStore } from "../leads";
import { sync } from "../sync";
import { Icon } from "./Icon";

export interface LeadAiContext {
  isSignedIn: boolean;
  userId: string | null;
  token: string | null;
  quota: ScanQuota | null;
  /** True when a profile is saved, false when confirmed missing, null while loading. */
  hasProfile: boolean | null;
  profileHash: string | null;
  onQuotaUpdate: (quota: ScanQuota) => void;
}

interface LeadScoreSectionProps {
  lead: Lead;
  ai: LeadAiContext;
  variant: "card" | "detail";
}

export function LeadScoreSection({ lead, ai, variant }: LeadScoreSectionProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ScoreLeadErrorView | null>(null);
  const scoreIdRef = useRef<string | null>(null);
  const activeRef = useRef(true);

  useEffect(() => {
    activeRef.current = true;
    return () => {
      activeRef.current = false;
    };
  }, []);

  // Reset retry id when scoring inputs or profile change so a new request gets a fresh quota slot.
  const inputSignature = `${lead.id}|${lead.name}|${lead.phone}|${lead.email}|${lead.company}|${lead.website}|${ai.profileHash ?? ""}`;
  const prevSigRef = useRef(inputSignature);
  useEffect(() => {
    if (prevSigRef.current !== inputSignature) {
      prevSigRef.current = inputSignature;
      scoreIdRef.current = null;
      setError(null);
    }
  }, [inputSignature]);

  const savedScore = getLeadScore(lead);
  const stale = isScoreStale(lead, ai.profileHash);
  const isPaid = ai.isSignedIn && ai.quota !== null && ai.quota.limit > 0;
  const isFree = ai.isSignedIn && ai.quota !== null && ai.quota.limit === 0;
  const quotaExhausted = ai.quota !== null && ai.quota.limit > 0 && ai.quota.used >= ai.quota.limit;
  const hasContact = Boolean(
    lead.name.trim() ||
      lead.phone.trim() ||
      lead.email.trim() ||
      lead.company.trim() ||
      lead.website.trim(),
  );

  async function runScore() {
    if (!sync || !ai.token) {
      setError({
        message: "Your session expired. Sign in again in Settings to score leads.",
        action: null,
      });
      return;
    }
    if (ai.hasProfile === false) {
      setError({
        message: "Save your company profile in Settings before scoring leads.",
        action: "settings",
      });
      return;
    }
    if (!hasContact) {
      setError({
        message: "Add at least one contact detail before scoring this lead.",
        action: null,
      });
      return;
    }
    const currentToken = sync.getToken();
    if (!currentToken) {
      setError({
        message: "Your session expired. Sign in again in Settings to score leads.",
        action: null,
      });
      return;
    }
    const currentKey = accountCacheKey(ai.userId, currentToken);
    const requestId = (scoreIdRef.current ??= createId());
    setBusy(true);
    setError(null);
    try {
      const result = await sync.getApi().scoreLead(currentToken, requestId, {
        name: lead.name,
        phone: lead.phone,
        email: lead.email,
        company: lead.company,
        website: lead.website,
      });
      if (sync.getToken() !== currentToken) return;
      scoreIdRef.current = null;
      setAccountCache(currentKey, "quota", result.quota);
      if (activeRef.current) ai.onQuotaUpdate(result.quota);
      try {
        leadStore.setScore(lead.id, result.score, result.profileHash);
      } catch {
        if (activeRef.current) {
          setError({
            message: "Score received, but could not be saved. Browser storage may be full or blocked.",
            action: null,
          });
        }
      }
    } catch (err) {
      if (activeRef.current) setError(describeScoreLeadError(err));
    } finally {
      if (activeRef.current) setBusy(false);
    }
  }

  if (!savedScore) {
    if (!ai.isSignedIn) return null;
    if (isFree) {
      if (variant !== "detail") return null;
      return (
        <div className="panel flex flex-wrap items-center justify-between gap-3 py-4">
          <p className="min-w-0 flex-1 text-[0.875rem] text-body">
            Upgrade to score leads as Hot, Warm or Cold with AI.
          </p>
          <a href="#/plans" className="btn min-h-11 px-4 text-xs">
            View plans
          </a>
        </div>
      );
    }
    if (!isPaid) return null;

    return (
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            className="btn min-h-11 border-accent/45 bg-accent-soft px-3.5 text-[0.8125rem] font-bold text-accent-text hover:border-accent hover:bg-accent/25"
            aria-busy={busy}
            disabled={busy || quotaExhausted}
            onClick={runScore}
          >
            <Icon
              name="sparkles"
              className={`size-3.5 ${busy ? "animate-pulse" : ""}`}
              strokeWidth={2.2}
            />
            {busy ? "Scoring..." : "Score with AI"}
          </button>
          {quotaExhausted && (
            <span className="text-[0.8125rem] text-muted">
              Monthly AI limit reached.{" "}
              <a href="#/plans" className="font-bold text-accent-text underline underline-offset-2">
                View plans
              </a>
            </span>
          )}
        </div>
        {error && <ScoreErrorAlert error={error} />}
      </div>
    );
  }

  return (
    <div className="space-y-2.5 rounded-[18px] border border-hairline bg-panel-subtle px-3.5 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className={`chip uppercase ${RATING_STYLE[savedScore.rating]}`}>
            {RATING_LABELS[savedScore.rating]} · {savedScore.points}
          </span>
          {stale && isPaid && (
            <span className="text-[0.75rem] font-semibold text-warning">Profile changed</span>
          )}
        </div>
        {stale && isPaid && (
          <button
            type="button"
            className="btn min-h-11 border-accent/45 bg-accent-soft px-3 text-[0.75rem] font-bold text-accent-text hover:border-accent hover:bg-accent/25"
            aria-busy={busy}
            disabled={busy || quotaExhausted}
            onClick={runScore}
          >
            <Icon
              name="sparkles"
              className={`size-3.5 ${busy ? "animate-pulse" : ""}`}
              strokeWidth={2.2}
            />
            {busy ? "Rescoring..." : "Rescore with AI"}
          </button>
        )}
      </div>

      <p className="text-[0.875rem] leading-relaxed text-body">{savedScore.why}</p>
      <p className="rounded-[14px] border border-hairline bg-panel px-3 py-2 text-[0.8125rem] leading-relaxed text-text">
        <span className="font-bold">Suggested pitch: </span>
        {savedScore.pitch}
      </p>

      {stale && isPaid && quotaExhausted && (
        <p className="text-[0.8125rem] text-muted">
          Monthly AI limit reached.{" "}
          <a href="#/plans" className="font-bold text-accent-text underline underline-offset-2">
            View plans
          </a>
        </p>
      )}
      {error && <ScoreErrorAlert error={error} />}
    </div>
  );
}

function ScoreErrorAlert({ error }: { error: ScoreLeadErrorView }) {
  return (
    <div
      role="alert"
      className="fade flex items-start gap-2 rounded-[16px] border border-danger/35 bg-danger/8 px-3 py-2.5 text-[0.8125rem] font-semibold text-danger"
    >
      <Icon name="alertCircle" className="mt-0.5 size-4 shrink-0" strokeWidth={2.2} />
      <div className="space-y-1">
        <p>{error.message}</p>
        {error.action === "plans" && (
          <a href="#/plans" className="inline-block font-bold underline underline-offset-2">
            View plans
          </a>
        )}
        {error.action === "settings" && (
          <a href="#/settings?tab=ai" className="inline-block font-bold underline underline-offset-2">
            Open AI settings
          </a>
        )}
      </div>
    </div>
  );
}
