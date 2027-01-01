import type { CompanyProfile, CompanyProfileDraft, Plan, ScanQuota } from "@leadlens/shared";
import { ApiError, NetworkError } from "./sync/api-client";

export const UNKNOWN_COMPANY_NOTE =
  "Limited reliable information available for this company. Review and fill in the fields manually before saving.";

/**
 * Merges an AI-drafted profile into editable form fields without erasing existing user text
 * when the model honestly leaves uncertain fields empty.
 */
export function applyCompanyProfileDraft(
  current: CompanyProfile,
  draft: CompanyProfileDraft,
): CompanyProfile {
  return {
    company: draft.company || current.company,
    offering: draft.what_they_sell || current.offering,
    idealCustomer: draft.ideal_customer || current.idealCustomer,
  };
}

export function companyProfileDraftNote(draft: CompanyProfileDraft): string {
  if (draft.notes.trim()) return draft.notes.trim();
  if (draft.confidence === "low") return UNKNOWN_COMPANY_NOTE;
  return "";
}

/**
 * Formats monthly AI scan usage without showing a stale "free plan" label when the
 * cached sign-in session lags behind an upgraded subscription, and labels shared team pools.
 */
export function quotaUsageSummary(
  quota: ScanQuota,
  livePlan: Plan | null,
  sessionPlan: Plan | null,
): string {
  if (quota.shared) {
    return quota.teamName
      ? `${quota.used} used this month from the ${quota.teamName} team pool.`
      : `${quota.used} used this month from your team's shared pool.`;
  }
  const plan = livePlan ?? (quota.limit > 0 && sessionPlan === "free" ? null : sessionPlan);
  return plan
    ? `${quota.used} used this month on the ${plan} plan.`
    : `${quota.used} used this month.`;
}

export function describeProfileLookupError(error: unknown): {
  message: string;
  showPlansLink: boolean;
} {
  if (error instanceof ApiError) {
    if (error.status === 402 || error.code === "plan_required" || error.code === "scan_limit_reached") {
      return { message: error.message, showPlansLink: true };
    }
    if (error.status === 429 || error.code === "rate_limited") {
      const waitSeconds = Math.ceil(error.retryAfterMs / 1000);
      if (waitSeconds > 60) {
        const minutes = Math.ceil(waitSeconds / 60);
        return {
          message: `Too many AI lookups right now. Try again in about ${minutes} ${minutes === 1 ? "minute" : "minutes"}, or enter details manually.`,
          showPlansLink: false,
        };
      }
      return {
        message: error.message || "Too many AI lookups right now. Wait a moment and try again.",
        showPlansLink: false,
      };
    }
    if (error.code === "ai_bad_answer") {
      return {
        message: "The AI returned an unusable response. Enter your details manually or try again.",
        showPlansLink: false,
      };
    }
    return { message: error.message, showPlansLink: false };
  }
  if (error instanceof NetworkError) {
    return {
      message: "Could not reach the AI service. Check your connection or enter your details manually.",
      showPlansLink: false,
    };
  }
  return {
    message: "Could not fill your profile with AI. Enter your details manually or try again.",
    showPlansLink: false,
  };
}
