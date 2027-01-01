import type { Lead, LeadStatus, WorkspaceLead } from "@leadlens/shared";
import { useMemo, useState } from "react";
import { contactLinks, introMessage, introSubject, websiteUrl } from "../../core/lead-actions";
import { filterLeads } from "../../core/lead-filter";
import { getLeadScore, RATING_LABELS, RATING_STYLE } from "../../core/lead-score";
import { STATUS_LABELS, STATUS_OPTIONS } from "../../core/lead-status";
import { countStatuses, groupDuplicates, leadKey, memberStats } from "../../core/team-leads";
import type { TeamStatus } from "../../core/team-store";
import { downloadTeamCsv, downloadVcard, titleOf, useLeads } from "../../leads";
import { usePlan } from "../../plan";
import { team } from "../../team";
import { EmailAction } from "../EmailAction";
import { Icon } from "../Icon";
import { LockedAction } from "../LockedAction";
import { PillSelect } from "../PillSelect";
import { Sheet } from "../Sheet";
import { WebsiteLink } from "../WebsiteLink";
import { MergeSheet } from "./MergeSheet";
import { Avatar, EmptyState, ErrorText, LoadState, shortDate, StaleNotice, useAction } from "./shared";

/** More are shown on request, as a team can have thousands. */
const PAGE = 40;

const STATUS_COLORS: Record<LeadStatus, string> = {
  "follow-up": "border-warning/40 bg-warning/12 text-warning",
  contacted: "border-border bg-pill text-text",
  connected: "border-success/40 bg-success/12 text-success",
};

interface TeamLeadsProps {
  status: TeamStatus;
  userId: string;
  isOwner: boolean;
  /** Only the leads of this person, from the address. */
  scannedBy: string;
}

export function TeamLeads({ status, userId, isOwner, scannedBy }: TeamLeadsProps) {
  const { leads, leadsPhase, workspace, waiting, keptApart, isPaused } = status;
  const [search, setSearch] = useState("");
  const [stage, setStage] = useState<LeadStatus | "all">("all");
  const [person, setPerson] = useState(scannedBy);
  const [filtersOpen, setFiltersOpen] = useState(Boolean(scannedBy));
  const [limit, setLimit] = useState(PAGE);
  const [sheet, setSheet] = useState<"share" | "merge" | null>(null);

  // Merging changes leads, which a paused team does not allow.
  const canManage = isOwner && !isPaused;
  const duplicates = useMemo(
    () => (canManage && leads ? groupDuplicates(leads).filter(({ key }) => !keptApart.includes(key)) : []),
    [canManage, leads, keptApart],
  );
  const people = useMemo(
    () => memberStats(workspace?.members ?? [], leads ?? []).filter(({ total }) => total > 0),
    [workspace, leads],
  );
  const reload = () => void team!.reload();

  if (!leads) return <LoadState phase={leadsPhase} what="team leads" onRetry={reload} />;

  const visible = (filterLeads(leads, search, stage) as WorkspaceLead[]).filter(
    (lead) => !person || lead.scannedBy === person,
  );
  const counts = countStatuses(leads);
  const filterCount = Number(stage !== "all") + Number(Boolean(person));
  const clear = () => {
    setSearch("");
    setStage("all");
    setPerson("");
  };

  return (
    <div className="space-y-4">
      <StaleNotice phase={leadsPhase} onRetry={reload} />
      {waiting.length > 0 && (
        <p role="status" className="flex items-center gap-2.5 rounded-[22px] border border-hairline bg-panel px-4 py-3.5 text-[0.875rem] font-semibold text-text">
          <Icon name="upload" className="size-4.5 text-accent-text" strokeWidth={2} />
          {waiting.length === 1 ? "1 lead is" : `${waiting.length} leads are`} waiting to reach the team. They go out {isPaused ? "once it is active again" : "with the next sync"}.
        </p>
      )}

      {leads.length === 0 ? (
        <EmptyState
          icon="users"
          title="No team leads yet"
          body={
            isPaused
              ? "Nothing was shared before the team became read-only."
              : "Cards you scan while this team is selected land here for everyone. You can also share leads you already have."
          }
        >
          {!isPaused && (
            <>
              <a href="#/scan" className="btn btn-primary">
                <Icon name="aperture" className="size-5" strokeWidth={2.2} />
                Scan a card
              </a>
              <button type="button" className="btn" onClick={() => setSheet("share")}>
                Share my leads
              </button>
            </>
          )}
        </EmptyState>
      ) : (
        <>
          {duplicates.length > 0 && (
            <button
              type="button"
              className="panel panel-interactive flex w-full cursor-pointer items-center gap-3.5 rounded-[22px] p-3.5 text-left"
              onClick={() => setSheet("merge")}
            >
              <span className="flex size-11 shrink-0 items-center justify-center rounded-[16px] bg-accent text-on-accent">
                <Icon name="merge" className="size-5" strokeWidth={2.2} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-heading text-[1.0625rem] leading-tight font-extrabold text-text">
                  {duplicates.length === 1 ? "1 contact was" : `${duplicates.length} contacts were`} scanned more than once
                </span>
                <span className="mt-0.5 block text-[0.8125rem] font-medium text-muted">Compare and merge</span>
              </span>
              <Icon name="arrowRight" className="size-5 text-accent-text" strokeWidth={2.2} />
            </button>
          )}

          <div className="flex items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <Icon
                name="search"
                className="pointer-events-none absolute top-1/2 left-4 size-4.5 -translate-y-1/2 text-muted"
                strokeWidth={2}
              />
              <input
                type="search"
                aria-label="Search team leads"
                placeholder={`Search ${leads.length} ${leads.length === 1 ? "lead" : "leads"}`}
                className="field field-pill pl-11"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>
            <button
              type="button"
              className={`relative inline-flex size-12 shrink-0 cursor-pointer items-center justify-center rounded-full border transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.95] ${
                filtersOpen || filterCount > 0
                  ? "border-accent-text bg-accent-soft text-accent-text"
                  : "border-border bg-input text-muted hover:border-muted hover:text-text"
              }`}
              aria-label={filterCount > 0 ? `Filters, ${filterCount} active` : "Filters"}
              aria-expanded={filtersOpen}
              title="Filters"
              onClick={() => setFiltersOpen((open) => !open)}
            >
              <Icon name="slidersHorizontal" className="size-5" strokeWidth={2} />
              {filterCount > 0 && (
                <span
                  aria-hidden="true"
                  className="absolute -top-1 -right-1 flex size-5 items-center justify-center rounded-full bg-accent text-[0.6875rem] leading-none font-extrabold text-on-accent tabular-nums ring-2 ring-bg"
                >
                  {filterCount}
                </span>
              )}
            </button>
            <button
              type="button"
              className="btn size-12 shrink-0 px-0"
              title="Export as CSV"
              aria-label={`Export ${visible.length} ${visible.length === 1 ? "lead" : "leads"} as CSV`}
              disabled={visible.length === 0}
              onClick={() => downloadTeamCsv(visible, status.active?.name ?? "")}
            >
              <Icon name="download" className="size-5" strokeWidth={2} />
            </button>
            {!isPaused && (
              <button
                type="button"
                className="btn shrink-0 px-0 max-sm:size-12 sm:px-5"
                title="Share my leads"
                aria-label="Share my leads with the team"
                onClick={() => setSheet("share")}
              >
                <Icon name="plus" className="size-5" strokeWidth={2.2} />
                <span className="hidden sm:inline">Share my leads</span>
              </button>
            )}
          </div>

          {filtersOpen && (
            <div role="group" aria-label="Filter team leads" className="fade relative z-10 flex flex-wrap gap-2">
              <PillSelect
                label="Scanned by"
                className="max-w-56 border-hairline bg-panel px-4 text-[0.875rem] text-text hover:border-border"
                value={person}
                options={[
                  { value: "", label: "Everyone" },
                  ...people.map(({ userId: id, name, total }) => ({ value: id, label: `${id === userId ? "You" : name} (${total})` })),
                ]}
                onChange={setPerson}
              />
              <PillSelect
                label="Status"
                className="border-hairline bg-panel px-4 text-[0.875rem] text-text hover:border-border"
                value={stage}
                options={[
                  { value: "all", label: "Every status" },
                  ...STATUS_OPTIONS.map(({ value, label }) => ({ value, label: `${label} (${counts[value]})` })),
                ]}
                onChange={setStage}
              />
            </div>
          )}

          <p role="status" className="sr-only">
            {`${visible.length} of ${leads.length} leads shown`}
          </p>
          {visible.length === 0 ? (
            <div className="panel flex flex-col items-center px-6 py-12 text-center">
              <h2>No matching leads</h2>
              <p className="mt-1 text-[0.9375rem] text-muted">Try another word or clear the filters.</p>
              <button type="button" className="btn mt-5 min-h-11 px-5 text-sm" onClick={clear}>
                Clear filters
              </button>
            </div>
          ) : (
            <ul className="grid items-start gap-3.5 lg:grid-cols-2">
              {visible.slice(0, limit).map((lead) => (
                <TeamLeadCard
                  key={leadKey(lead)}
                  lead={lead}
                  isMine={lead.scannedBy === userId}
                  canRemove={canManage || lead.scannedBy === userId}
                />
              ))}
            </ul>
          )}
          {visible.length > limit && (
            <button type="button" className="btn w-full" onClick={() => setLimit(limit + PAGE)}>
              Show {Math.min(PAGE, visible.length - limit)} more of {visible.length}
            </button>
          )}
        </>
      )}

      {sheet === "share" && !isPaused && <ShareSheet leads={leads} waiting={waiting} userId={userId} onClose={() => setSheet(null)} />}
      {sheet === "merge" && <MergeSheet groups={duplicates} memberIds={workspace?.members.map((member) => member.userId) ?? []} onClose={() => setSheet(null)} />}
    </div>
  );
}

interface TeamLeadCardProps {
  lead: WorkspaceLead;
  isMine: boolean;
  canRemove: boolean;
}

function TeamLeadCard({ lead, isMine, canRemove }: TeamLeadCardProps) {
  const title = titleOf(lead);
  const event = lead.eventName ?? undefined;
  // Whoever withdraws their own scan does not withdraw those of teammates.
  const bringsBack = isMine && lead.mergedFrom.some(({ userId }) => userId !== lead.scannedBy);
  const links = contactLinks(lead, event);
  // Not for members on the Free plan once the team is read-only.
  const { hasPaidAccess } = usePlan();
  const score = hasPaidAccess ? getLeadScore(lead) : null;
  const site = websiteUrl(lead.website);
  const [confirming, setConfirming] = useState(false);
  const { isBusy, error, run } = useAction();
  const alsoBy = [...new Set(lead.mergedFrom.filter(({ userId }) => userId !== lead.scannedBy).map(({ name }) => name))];

  return (
    <li className="panel panel-interactive space-y-3.5 p-4 sm:p-5">
      <div className="flex items-start gap-3">
        <Avatar name={title} className="size-12 text-[0.9375rem]" />
        <div className="min-w-0 flex-1 wrap-anywhere">
          <h2 className="text-pretty">{title}</h2>
          {(lead.company || site) && (
            <p className="mt-0.5 text-[0.875rem] font-medium text-muted">
              {lead.company !== title && lead.company}
              {site && (
                <WebsiteLink
                  website={lead.website}
                  company={lead.company}
                  className="icon-btn -my-3.5 -ml-1.5 align-middle text-accent-text"
                  ariaLabel={`Open the website of ${lead.company || title} in a new tab`}
                  title="Open website"
                >
                  <Icon name="externalLink" className="size-4" strokeWidth={2.2} />
                </WebsiteLink>
              )}
            </p>
          )}
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <span className={`chip ${STATUS_COLORS[lead.status]}`}>
          <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
          {STATUS_LABELS[lead.status]}
        </span>
        {score && (
          <span className={`chip ${RATING_STYLE[score.rating]}`} title={score.why}>
            {RATING_LABELS[score.rating]} {score.points}
          </span>
        )}
        {event && (
          <span className="chip min-w-0 border-hairline text-muted">
            <Icon name="calendar" className="size-3.5" strokeWidth={2.2} />
            <span className="truncate">{event}</span>
          </span>
        )}
      </div>

      {(lead.phone || lead.email) && (
        <div className="space-y-1 text-[0.9rem] font-semibold wrap-anywhere text-text tabular-nums">
          {lead.phone && <p>{lead.phone}</p>}
          {lead.email && <p>{lead.email}</p>}
        </div>
      )}
      {lead.notes && (
        <p className="line-clamp-4 text-[0.875rem] leading-relaxed whitespace-pre-line wrap-anywhere text-body">{lead.notes}</p>
      )}

      {confirming && (
        <div className="fade space-y-3 rounded-[18px] border border-danger/35 bg-danger/10 px-4 py-3">
          <p className="text-[0.875rem] font-semibold text-text">
            Take this lead out of the team? It stays in {isMine ? "your" : `${lead.scannedByName}'s`} personal leads.
            {bringsBack && " Teammates who scanned this contact and are still in the team get their own lead back here."}
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              className="btn btn-danger-solid min-h-11 px-4 text-sm"
              disabled={isBusy}
              onClick={() => void run(() => team!.unshare(lead))}
            >
              {isBusy ? "Removing" : "Remove"}
            </button>
            <button type="button" className="btn min-h-11 px-4 text-sm" onClick={() => setConfirming(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}
      <ErrorText>{error}</ErrorText>

      <div className="flex items-center gap-2 border-t border-hairline pt-2.5">
        <p className="min-w-0 flex-1 text-[0.8125rem] leading-snug font-medium wrap-anywhere text-muted">
          <span className="block">
            Scanned by <strong className="font-bold text-text">{isMine ? "you" : lead.scannedByName}</strong>, {shortDate(lead.createdAt)}
          </span>
          {alsoBy.length > 0 && <span className="block">Also scanned by {alsoBy.join(", ")}</span>}
        </p>
        <div className="-mr-2 flex shrink-0 items-center">
          {links.call && (
            <a href={links.call} className="icon-btn" aria-label={`Call ${title}`} title="Call">
              <Icon name="phone" className="size-4.5" strokeWidth={2} />
            </a>
          )}
          {links.whatsapp && !hasPaidAccess && <LockedAction label="WhatsApp" title={title} className="icon-btn" icon="message" />}
          {links.whatsapp && hasPaidAccess && (
            <a
              href={links.whatsapp}
              target="_blank"
              rel="noopener noreferrer"
              className="icon-btn"
              aria-label={`WhatsApp ${title}`}
              title="WhatsApp"
            >
              <Icon name="message" className="size-4.5" strokeWidth={2} />
            </a>
          )}
          {hasPaidAccess ? (
            <EmailAction
              draft={{ to: lead.email, subject: introSubject(event), body: introMessage(lead.name, event) }}
              className="icon-btn"
              ariaLabel={`Email ${title}`}
              title="Email"
            >
              <Icon name="mail" className="size-4.5" strokeWidth={2} />
            </EmailAction>
          ) : (
            lead.email && <LockedAction label="Email" title={title} className="icon-btn" icon="mail" />
          )}
          <button
            type="button"
            className="icon-btn max-[380px]:hidden"
            aria-label={`Save ${title} to phone contacts`}
            title="Save contact"
            onClick={() => downloadVcard(lead)}
          >
            <Icon name="userPlus" className="size-4.5" strokeWidth={2} />
          </button>
          {canRemove && (
            <button
              type="button"
              className="icon-btn hover:bg-danger/12 hover:text-danger"
              aria-label={`Remove ${title} from the team`}
              title="Remove from team"
              aria-expanded={confirming}
              onClick={() => setConfirming(!confirming)}
            >
              <Icon name="x" className="size-4.5" strokeWidth={2} />
            </button>
          )}
        </div>
      </div>
    </li>
  );
}

interface ShareSheetProps {
  leads: readonly WorkspaceLead[];
  waiting: readonly string[];
  userId: string;
  onClose: () => void;
}

/** Leads from the personal space that the team does not have yet. */
function ShareSheet({ leads, waiting, userId, onClose }: ShareSheetProps) {
  const own = useLeads();
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState("");
  const known = new Set([
    ...waiting,
    ...leads.filter(({ scannedBy }) => scannedBy === userId).map(({ id }) => id),
    ...leads.flatMap(({ mergedFrom }) => mergedFrom.filter((from) => from.userId === userId).map(({ leadId }) => leadId)),
  ]);
  const open = own.filter(({ id }) => !known.has(id));
  const count = open.filter(({ id }) => chosen.has(id)).length;
  const hasAll = count === open.length;

  function toggle({ id }: Lead) {
    const next = new Set(chosen);
    if (!next.delete(id)) next.add(id);
    setChosen(next);
  }

  function share() {
    try {
      team!.share(open.filter(({ id }) => chosen.has(id)).map(({ id }) => id));
      onClose();
    } catch {
      setError("This could not be saved. Browser storage may be full or blocked.");
    }
  }

  if (open.length === 0) {
    return (
      <Sheet
        title="Nothing left to share"
        description={own.length === 0 ? "You have no personal leads yet." : "The team already has all of your leads."}
        onClose={onClose}
      >
        <button type="button" className="btn w-full" onClick={onClose}>
          Close
        </button>
      </Sheet>
    );
  }
  return (
    <Sheet title="Share my leads" description="Everyone in the team can see what you share." onClose={onClose}>
      <button
        type="button"
        className="btn btn-quiet -my-2 px-0 text-sm text-accent-text"
        onClick={() => setChosen(new Set(hasAll ? [] : open.map(({ id }) => id)))}
      >
        {hasAll ? "Choose none" : `Choose all ${open.length}`}
      </button>
      <ul className="max-h-[45dvh] space-y-2 overflow-y-auto">
        {open.map((lead) => (
          <li key={lead.id}>
            <label className="flex min-h-14 cursor-pointer items-center gap-3 rounded-[18px] border border-hairline bg-panel-subtle px-3.5 py-2 transition-colors has-checked:border-accent-text has-checked:bg-accent-soft has-focus-visible:border-accent-text">
              <input
                type="checkbox"
                className="size-5 shrink-0 cursor-pointer accent-accent"
                checked={chosen.has(lead.id)}
                onChange={() => toggle(lead)}
              />
              <span className="min-w-0 flex-1 wrap-anywhere">
                <span className="block text-[0.9375rem] leading-tight font-bold text-text">{titleOf(lead)}</span>
                {lead.company && lead.company !== titleOf(lead) && (
                  <span className="mt-0.5 block text-[0.8125rem] font-medium text-muted">{lead.company}</span>
                )}
              </span>
            </label>
          </li>
        ))}
      </ul>
      <ErrorText>{error}</ErrorText>
      <button type="button" className="btn btn-primary w-full" disabled={count === 0} onClick={share}>
        {count === 0 ? "Choose leads to share" : count === 1 ? "Share 1 lead" : `Share ${count} leads`}
      </button>
    </Sheet>
  );
}
