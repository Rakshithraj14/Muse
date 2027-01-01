import type { Lead, ScanQuota } from "@leadlens/shared";
import { useState } from "react";
import { getLeadScore, RATING_LABELS, RATING_STYLE } from "../core/lead-score";
import { usePlan } from "../plan";
import { Icon } from "./Icon";
import { UpgradeNotice } from "./UpgradeNotice";

interface LeadScoreSectionProps {
  lead: Lead;
  /** Null while signed out or loading. */
  quota: ScanQuota | null;
  variant: "card" | "detail";
}

/** Shows the score and optional per-criterion breakdown. Leads are scored by themselves, see `core/auto-score.ts`. */
export function LeadScoreSection({ lead, quota, variant }: LeadScoreSectionProps) {
  const { hasPaidAccess } = usePlan();
  const savedScore = getLeadScore(lead);
  const [expanded, setExpanded] = useState(variant === "detail");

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

  const breakdown = savedScore.breakdown ?? [];

  return (
    <div className="space-y-2.5 rounded-[18px] border border-hairline bg-panel-subtle px-3.5 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className={`chip uppercase ${RATING_STYLE[savedScore.rating]}`}>
          {RATING_LABELS[savedScore.rating]} · {savedScore.points}/100
        </span>
        {breakdown.length > 0 && variant === "card" && (
          <button
            type="button"
            className="inline-flex min-h-8 cursor-pointer items-center gap-1 rounded-full px-2.5 text-[0.75rem] font-bold text-accent-text hover:bg-accent-soft"
            aria-expanded={expanded}
            onClick={() => setExpanded((open) => !open)}
          >
            {expanded ? "Hide breakdown" : `${breakdown.length} criteria`}
            <Icon
              name="chevronDown"
              className={`size-3.5 transition-transform duration-150 ${expanded ? "rotate-180" : ""}`}
              strokeWidth={2.4}
            />
          </button>
        )}
      </div>

      <p className="text-[0.875rem] leading-relaxed text-body">{savedScore.why}</p>

      {breakdown.length > 0 && expanded && (
        <ul aria-label="Score breakdown by criterion" className="space-y-2 border-t border-hairline pt-2.5">
          {breakdown.map((item, index) => {
            const pct = item.maxPoints > 0 ? Math.min(100, Math.round((item.score / item.maxPoints) * 100)) : 0;
            return (
              <li key={item.id ?? `${item.name}-${index}`} className="space-y-1">
                <div className="flex items-baseline justify-between gap-2 text-[0.8125rem]">
                  <span className="font-bold text-text">{item.name}</span>
                  <span className="font-heading font-extrabold text-text tabular-nums">
                    {item.score}/{item.maxPoints}
                  </span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-pill">
                  <div
                    className="h-full rounded-full bg-accent transition-[width] duration-200"
                    style={{ width: `${pct}%` }}
                  />
                </div>
                {item.note && <p className="text-[0.75rem] leading-snug text-muted">{item.note}</p>}
              </li>
            );
          })}
        </ul>
      )}

      <p className="rounded-[14px] border border-hairline bg-panel px-3 py-2 text-[0.8125rem] leading-relaxed text-text">
        <span className="font-bold">Suggested pitch: </span>
        {savedScore.pitch}
      </p>
    </div>
  );
}
