import type { CompanyProfile, Lead, LeadScore } from "@leadlens/shared";
import { companyProfileFingerprint } from "@leadlens/shared/schemas";
import { ApiError, NetworkError } from "./sync/api-client";

export const RATING_STYLE: Record<LeadScore["rating"], string> = {
  hot: "border-danger/45 bg-danger/12 text-danger",
  warm: "border-warning/45 bg-warning/12 text-warning",
  cold: "border-border bg-pill text-muted",
};

export const RATING_LABELS: Record<LeadScore["rating"], string> = {
  hot: "Hot",
  warm: "Warm",
  cold: "Cold",
};

export interface SavedLeadScore extends LeadScore {
  profileHash: string | null;
}

/** Reads the complete score stored on a lead, or null if unscored/incomplete. */
export function getLeadScore(lead: Lead): SavedLeadScore | null {
  if (
    !lead.scoreRating ||
    typeof lead.scorePoints !== "number" ||
    !lead.scoreWhy ||
    !lead.scorePitch
  ) {
    return null;
  }
  return {
    rating: lead.scoreRating,
    points: lead.scorePoints,
    why: lead.scoreWhy,
    pitch: lead.scorePitch,
    profileHash: lead.scoreProfileHash ?? null,
  };
}

/**
 * True when the lead already has a score, a company profile is saved, and the lead
 * was scored under a different (or missing/legacy) profile fingerprint.
 */
export function isScoreStale(lead: Lead, currentProfileHash: string | null): boolean {
  const score = getLeadScore(lead);
  if (!score || !currentProfileHash) return false;
  return score.profileHash !== currentProfileHash;
}

export function profileHashOf(profile: CompanyProfile | null | undefined): string | null {
  return profile ? companyProfileFingerprint(profile) : null;
}

export interface ScoreLeadErrorView {
  message: string;
  action: "plans" | "settings" | null;
}

export function describeScoreLeadError(error: unknown): ScoreLeadErrorView {
  if (error instanceof ApiError) {
    if (error.status === 402 || error.code === "plan_required" || error.code === "scan_limit_reached") {
      return {
        message: error.message || "Upgrade your plan to score leads with AI.",
        action: "plans",
      };
    }
    if (error.code === "profile_required") {
      return {
        message: error.message || "Save your company profile in Settings before scoring leads.",
        action: "settings",
      };
    }
    if (error.status === 502 || error.code === "ai_bad_answer") {
      return {
        message: error.message || "The AI's answer could not be used. This request was not counted.",
        action: null,
      };
    }
    return {
      message: error.message || "AI scoring is not available right now. This request was not counted.",
      action: null,
    };
  }
  if (error instanceof NetworkError) {
    return {
      message: "Could not reach LeadLens to score this lead. Check your connection and try again.",
      action: null,
    };
  }
  return {
    message: "Could not score this lead right now. Please try again.",
    action: null,
  };
}
