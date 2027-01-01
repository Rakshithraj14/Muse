import type { Lead, LeadScore } from "@leadlens/shared";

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
  const score: SavedLeadScore = {
    rating: lead.scoreRating,
    points: lead.scorePoints,
    why: lead.scoreWhy,
    pitch: lead.scorePitch,
    profileHash: lead.scoreProfileHash ?? null,
  };
  if (Array.isArray(lead.scoreBreakdown) && lead.scoreBreakdown.length > 0) {
    score.breakdown = lead.scoreBreakdown;
  }
  return score;
}
