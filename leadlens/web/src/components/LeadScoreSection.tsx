import type { Lead, ScanQuota } from "@leadlens/shared";
import { usePlan } from "../plan";
import { UpgradeNotice } from "./UpgradeNotice";
import { getLeadScore, RATING_LABELS, RATING_STYLE } from "../core/lead-score";

interface LeadScoreSectionProps {
  lead: Lead;
  /** Null while signed out or loading. */
  quota: ScanQuota | null;
  variant: "card" | "detail";
}

/** Shows the score. Leads are scored by themselves, see `core/auto-score.ts`. */
export function LeadScoreSection({ lead, quota, variant }: LeadScoreSectionProps) {
  const { hasPaidAccess } = usePlan();
  const savedScore = getLeadScore(lead);

  if (!hasPaidAccess) {
    // Only where one lead is open, or every card would repeat it.
    if (variant !== "detail") return null;
    return (
      <UpgradeNotice>
        {savedScore
          ? "The rating of this lead is kept. You see it again with a paid plan."
          : "With a paid plan, AI rates your leads as Hot, Warm or Cold."}
      </UpgradeNotice>
    );
  }

  if (!savedScore) {
    if (variant !== "detail" || !quota || quota.used < quota.limit) return null;
    return (
      <UpgradeNotice>
        {quota.limit === 0
          ? "With a paid plan or a running team, AI rates your leads as Hot, Warm or Cold."
          : quota.shared
            ? "Your team's monthly AI limit is reached."
            : "Monthly AI limit reached."}
      </UpgradeNotice>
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
