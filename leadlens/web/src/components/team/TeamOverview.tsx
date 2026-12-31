import type { LeadStatus } from "@leadlens/shared";
import { useMemo } from "react";
import { STATUS_LABELS, STATUSES } from "../../core/lead-status";
import { countStatuses, memberStats, ROLE_LABELS, type MemberStats } from "../../core/team-leads";
import type { TeamStatus } from "../../core/team-store";
import { team } from "../../team";
import { Icon } from "../Icon";
import { Avatar, LoadState, shortDate, StaleNotice } from "./shared";

const COLORS: Record<LeadStatus, string> = {
  "follow-up": "bg-warning",
  contacted: "bg-muted",
  connected: "bg-success",
};

/** For owners and managers: how the leads are spread over the team, and what is still open. */
export function TeamOverview({ status, userId }: { status: TeamStatus; userId: string }) {
  const { leads, leadsPhase, workspace } = status;
  const rows = useMemo(() => memberStats(workspace?.members ?? [], leads ?? []), [workspace, leads]);
  const reload = () => void team!.reload();
  if (!leads || !workspace) return <LoadState phase={leads ? status.phase : leadsPhase} what="team numbers" onRetry={reload} />;
  const counts = countStatuses(leads);

  return (
    <div className="space-y-5">
      <StaleNotice phase={leadsPhase} onRetry={reload} />
      <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-[1.3fr_1fr_1fr_1fr] sm:gap-3">
        <div className="stat-hero col-span-3 flex items-end justify-between gap-4 sm:col-span-1 sm:flex-col sm:items-start sm:gap-3">
          <p className="text-[0.8125rem] font-bold text-stat-hero-muted">Team leads</p>
          <p className="numeral text-[3.25rem] text-lime-frame sm:text-[3.5rem]">{leads.length}</p>
        </div>
        {STATUSES.map((stage) => (
          <div key={stage} className="panel flex flex-col justify-between gap-3 p-3.5 sm:p-5">
            <p className="flex items-start gap-1.5 text-[0.75rem] leading-tight font-bold text-muted sm:text-[0.8125rem]">
              <span aria-hidden="true" className={`mt-1 size-2 shrink-0 rounded-full ${COLORS[stage]}`} />
              {STATUS_LABELS[stage]}
            </p>
            <p className="numeral text-[2.125rem] text-text sm:text-[2.75rem]">{counts[stage]}</p>
          </div>
        ))}
      </div>

      <section className="space-y-3">
        <h2>By person</h2>
        <ul className="panel divide-y divide-hairline py-1 sm:py-1">
          {rows.map((row) => (
            <Person key={row.userId} row={row} isYou={row.userId === userId} />
          ))}
        </ul>
      </section>
    </div>
  );
}

function Person({ row, isYou }: { row: MemberStats; isYou: boolean }) {
  const { name, role, total, merged, byStatus, lastLeadAt } = row;
  const details = [
    role ? ROLE_LABELS[role] : "Has left the team",
    lastLeadAt ? `last lead ${shortDate(lastLeadAt)}` : "no leads yet",
    merged > 0 && `${merged} merged into others`,
  ].filter(Boolean);
  const body = (
    <>
      <span className="flex min-w-0 items-center gap-3">
        <Avatar name={name} />
        <span className="min-w-0 flex-1 wrap-anywhere">
          <span className="block font-bold text-text">
            {name}
            {isYou && <span className="font-medium text-muted"> (you)</span>}
          </span>
          <span className="block text-[0.8125rem] font-medium text-muted">{details.join(", ")}</span>
        </span>
        <span className="numeral text-[1.75rem] text-text sm:hidden">{total}</span>
      </span>
      <span className="numeral hidden text-right text-[1.75rem] text-text sm:block">{total}</span>
      <span className="min-w-0 space-y-2">
        <span aria-hidden="true" className="flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-pill">
          {STATUSES.map(
            (stage) =>
              byStatus[stage] > 0 && <span key={stage} className={COLORS[stage]} style={{ flexGrow: byStatus[stage] }} />,
          )}
        </span>
        <span className="flex flex-wrap gap-x-3.5 gap-y-0.5 text-[0.8125rem] font-medium text-muted">
          {STATUSES.filter((stage) => byStatus[stage] > 0).map((stage) => (
            <span key={stage} className="inline-flex items-center gap-1.5">
              <span aria-hidden="true" className={`size-1.5 rounded-full ${COLORS[stage]}`} />
              <strong className="font-bold text-text tabular-nums">{byStatus[stage]}</strong>
              {STATUS_LABELS[stage].toLowerCase()}
            </span>
          ))}
        </span>
      </span>
      <Icon name="arrowRight" className={`hidden size-4.5 text-muted sm:block ${total === 0 ? "invisible" : ""}`} strokeWidth={2} />
    </>
  );
  const layout = "grid gap-3 py-4 sm:grid-cols-[minmax(0,1.1fr)_3.5rem_minmax(0,1.3fr)_1.25rem] sm:items-center sm:gap-5";
  return (
    <li>
      {total > 0 ? (
        <a
          href={`#/team?${new URLSearchParams({ by: row.userId })}`}
          title={`Show the leads of ${name}`}
          className={`${layout} -mx-2.5 rounded-[18px] px-2.5 transition-colors hover:bg-panel-subtle`}
        >
          {body}
        </a>
      ) : (
        <div className={layout}>{body}</div>
      )}
    </li>
  );
}
