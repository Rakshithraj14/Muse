import type { Lead, ScanQuota } from "@leadlens/shared";
import { getLeadScore, RATING_LABELS, RATING_STYLE } from "../core/lead-score";

interface LeadScoreSectionProps {
  lead: Lead;
  /** Null while signed out or loading. */
  quota: ScanQuota | null;
  variant: "card" | "detail";
}

/** Shows the score. Leads are scored by themselves, see `core/auto-score.ts`. */
export function LeadScoreSection({ lead, quota, variant }: LeadScoreSectionProps) {
  const savedScore = getLeadScore(lead);

  if (!savedScore) {
    // Only where one lead is open, or every card would repeat it.
    if (variant !== "detail" || !quota || quota.used < quota.limit) return null;
    return (
      <div className="panel flex flex-wrap items-center justify-between gap-3 py-4">
        <p className="min-w-0 flex-1 text-[0.875rem] text-body">
          {quota.limit === 0
            ? "Upgrade to score leads as Hot, Warm or Cold with AI."
            : "Monthly AI limit reached."}
        </p>
        <a href="#/plans" className="btn min-h-11 px-4 text-xs">
          View plans
        </a>
      </div>
    );
  }

  return (
    <div className="space-y-2.5 rounded-[18px] border border-hairline bg-panel-subtle px-3.5 py-3">
      <span className={`chip uppercase ${RATING_STYLE[savedScore.rating]}`}>
        {RATING_LABELS[savedScore.rating]} · {savedScore.points}
      </span>
      <p className="text-[0.875rem] leading-relaxed text-body">{savedScore.why}</p>
      <p className="rounded-[14px] border border-hairline bg-panel px-3 py-2 text-[0.8125rem] leading-relaxed text-text">
        <span className="font-bold">Suggested pitch: </span>
        {savedScore.pitch}
      </p>
    </div>
  );
}
