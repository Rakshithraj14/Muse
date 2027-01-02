import type { LeadEvent } from "@leadlens/shared";
import { useRef, useState } from "react";
import { EventDialog } from "../components/EventDialog";
import { Icon } from "../components/Icon";
import { SectionTabs } from "../components/SectionTabs";
import { accountCacheKey, setAccountCache } from "../core/account-cache";
import { CardReview } from "../core/card-review";
import { dayOf, sortEvents } from "../core/events";
import { ApiError } from "../core/sync/api-client";
import { eventStore, leadStore, useEvents, useLeads } from "../leads";
import { leadsLink } from "../route";
import { sync, useSyncStatus } from "../sync";

const monthFormat = new Intl.DateTimeFormat(undefined, { month: "short" });
const dateFormat = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
});
const summaryDateFormat = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
});

export function EventsView() {
  const events = useEvents();
  const leads = useLeads();
  /** The event in the dialog, or "new". */
  const [editing, setEditing] = useState<LeadEvent | "new" | null>(null);
  const [notice, setNotice] = useState("");

  return (
    <div className="space-y-5">
      <div className="space-y-3 sm:flex sm:items-center sm:justify-between sm:gap-3 sm:space-y-0">
        <SectionTabs current="Events" />
        {events.length > 0 && (
          <div className="flex items-center justify-between gap-3 sm:justify-end">
            <span className="text-[0.875rem] font-semibold text-muted tabular-nums sm:hidden">
              {events.length} {events.length === 1 ? "event" : "events"}
            </span>
            <button
              type="button"
              className="btn btn-primary min-h-11 px-4 text-sm"
              onClick={() => setEditing("new")}
            >
              <Icon name="plus" className="size-4.5" strokeWidth={2.4} />
              New event
            </button>
          </div>
        )}
      </div>

      {notice && (
        <p role="status" className="text-[0.9375rem] font-semibold text-warning">
          {notice}
        </p>
      )}

      {events.length === 0 ? (
        <div className="stat-hero flex flex-col items-center px-6 py-14 text-center">
          <span className="flex size-16 items-center justify-center rounded-[22px] bg-lime-frame text-on-accent">
            <Icon name="calendar" className="size-8" strokeWidth={2} />
          </span>
          <h2 className="mt-5 text-[1.5rem] text-stat-hero-ink">Know where you met</h2>
          <p className="mt-2 max-w-[21rem] text-[0.9375rem] text-stat-hero-muted">
            Create the fair or conference you are at. Snap its poster for AI details, and cards you
            scan that day join it automatically.
          </p>
          <button
            type="button"
            className="btn btn-primary mt-7 min-h-13 px-7"
            onClick={() => setEditing("new")}
          >
            <Icon name="plus" className="size-5" strokeWidth={2.4} />
            Create your first event
          </button>
        </div>
      ) : (
        <ul className="space-y-3.5">
          {sortEvents(events).map((event) => (
            <EventCard
              key={event.id}
              event={event}
              leadCount={leads.filter((lead) => lead.eventId === event.id).length}
              onEdit={() => setEditing(event)}
            />
          ))}
        </ul>
      )}

      {editing && (
        <EventDialog
          event={editing === "new" ? undefined : editing}
          onSaved={(_, posterDropped) => {
            setNotice(
              posterDropped ? "Event saved without its poster because poster storage is full." : "",
            );
            setEditing(null);
          }}
          onCancel={() => setEditing(null)}
        />
      )}
    </div>
  );
}

interface EventCardProps {
  event: LeadEvent;
  leadCount: number;
  onEdit: () => void;
}

function EventCard({ event, leadCount, onEdit }: EventCardProps) {
  const { id, name, location, poster, aiSummary } = event;
  const account = useSyncStatus();
  const user = account?.user ?? null;
  const summaryRequestRef = useRef(new CardReview());

  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [error, setError] = useState("");
  const [summaryBusy, setSummaryBusy] = useState(false);
  const [summaryError, setSummaryError] = useState("");

  // Without a time, the browser would read the day as UTC and may show the one before.
  const day = new Date(`${event.date}T00:00`);
  const today = dayOf(new Date());
  const isToday = event.date === today;
  const isPastOrToday = event.date <= today;
  const summaryStale = Boolean(aiSummary && leadCount !== aiSummary.leadCount);

  function remove() {
    try {
      leadStore.leaveEvent(id);
      eventStore.remove(id);
    } catch {
      setConfirmingDelete(false);
      setError("This event could not be deleted. Browser storage may be blocked.");
    }
  }

  async function generateSummary() {
    if (leadCount === 0) {
      setSummaryError("Add or scan at least one lead for this event before generating a summary.");
      return;
    }
    if (!user || !sync) {
      setSummaryError("Sign in on Settings to generate an AI event summary.");
      return;
    }
    const token = sync.getToken();
    if (!token) {
      setSummaryError("Your session expired. Sign in again to generate this summary.");
      return;
    }
    setSummaryBusy(true);
    setSummaryError("");
    const cacheKey = accountCacheKey(user.id, token);
    const outcome = await summaryRequestRef.current.run((requestId) =>
      sync!.getApi().summarizeEvent(token, requestId, id),
    );
    if (!outcome.isCurrent) return;
    setSummaryBusy(false);
    if ("error" in outcome) {
      const err = outcome.error;
      if (err instanceof ApiError && err.quota) setAccountCache(cacheKey, "quota", err.quota);
      if (err instanceof ApiError && err.code === "event_not_found") {
        setSummaryError("Sync this event first, then try generating the summary again.");
      } else {
        setSummaryError(
          err instanceof ApiError
            ? err.message
            : "Could not generate the event summary. Check your connection and try again.",
        );
      }
      return;
    }
    // Prepare a fresh request id for the next explicit regeneration.
    summaryRequestRef.current.leave();
    setAccountCache(cacheKey, "quota", outcome.result.quota);
    try {
      eventStore.setSummary(id, outcome.result.summary);
    } catch {
      setSummaryError("Summary was generated, but could not be saved to browser storage.");
    }
  }

  function clearSummary() {
    try {
      eventStore.setSummary(id, null);
      setSummaryError("");
    } catch {
      setSummaryError("Could not clear the summary. Browser storage may be blocked.");
    }
  }

  return (
    <li
      className="panel panel-interactive space-y-4 p-4 sm:p-5"
      onKeyDown={(press) => {
        if (press.key === "Escape") setConfirmingDelete(false);
      }}
    >
      <div className="flex items-start gap-4">
        {poster ? (
          <img
            src={poster}
            alt={`Poster of ${name}`}
            className="h-24 w-18 shrink-0 rounded-[16px] border border-hairline object-cover"
          />
        ) : (
          <span
            aria-hidden="true"
            className="avatar-tile h-24 w-18 flex-col gap-1 rounded-[18px]"
          >
            <span className="numeral text-[2.25rem]">{day.getDate()}</span>
            <span className="text-[0.75rem] font-bold tracking-[0.06em] text-[#dfe4d5] uppercase">
              {monthFormat.format(day)}
            </span>
          </span>
        )}
        <div className="min-w-0 flex-1 space-y-1.5 break-words">
          <div className="flex flex-wrap items-center gap-1.5">
            {isToday && (
              <span className="chip border-accent bg-accent px-2.5 py-0.5 text-[0.6875rem] text-on-accent">
                Today
              </span>
            )}
            {isPastOrToday && leadCount > 0 && !aiSummary && (
              <span className="chip border-accent-text/35 bg-accent-soft px-2.5 py-0.5 text-[0.6875rem] text-accent-text">
                Ready for summary
              </span>
            )}
          </div>
          <h2 className="text-[1.1875rem] leading-snug text-pretty">{name}</h2>
          <p className="flex items-start gap-2 text-[0.875rem] leading-snug font-medium text-muted">
            <Icon name="calendar" className="mt-0.5 size-4" strokeWidth={2} />
            <span className="min-w-0">{dateFormat.format(day)}</span>
          </p>
          {location && (
            <p className="flex items-start gap-2 text-[0.875rem] leading-snug font-medium text-muted">
              <Icon name="mapPin" className="mt-0.5 size-4" strokeWidth={2} />
              <span className="min-w-0">{location}</span>
            </p>
          )}
        </div>
      </div>

      {aiSummary && (
        <section
          aria-label={`AI summary for ${name}`}
          className="fade space-y-3 rounded-[20px] border border-hairline bg-panel-subtle p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[0.75rem] font-extrabold tracking-[0.03em] text-accent-text uppercase">
              <Icon name="fileText" className="size-3.5" strokeWidth={2.2} />
              Post-event AI summary
            </span>
            <span className="text-[0.75rem] font-medium text-muted tabular-nums">
              {summaryDateFormat.format(new Date(aiSummary.generatedAt))}
            </span>
          </div>

          <p className="text-[0.9rem] leading-relaxed text-text">{aiSummary.overview}</p>

          <div className="flex flex-wrap gap-1.5 text-[0.75rem] font-bold tabular-nums">
            <span className="chip border-hairline bg-panel text-text">
              {aiSummary.leadCount} {aiSummary.leadCount === 1 ? "lead" : "leads"}
            </span>
            <span className="chip border-success/40 bg-success/12 text-success">
              Hot {aiSummary.hotCount}
            </span>
            <span className="chip border-warning/40 bg-warning/12 text-warning">
              Warm {aiSummary.warmCount}
            </span>
            <span className="chip border-border bg-pill text-muted">
              Cold {aiSummary.coldCount}
            </span>
          </div>

          {aiSummary.highlights.length > 0 && (
            <ul className="space-y-1.5 pl-4 text-[0.875rem] leading-snug text-body list-disc">
              {aiSummary.highlights.map((item, idx) => (
                <li key={idx}>{item}</li>
              ))}
            </ul>
          )}

          <div className="rounded-[14px] border border-accent-text/25 bg-accent-soft px-3.5 py-2.5 text-[0.8125rem] leading-snug text-text">
            <span className="font-extrabold text-accent-text">Follow-up focus: </span>
            {aiSummary.followUpFocus}
          </div>

          {summaryStale && (
            <p className="text-[0.75rem] font-semibold text-warning">
              Lead count changed since this summary ({aiSummary.leadCount} &rarr; {leadCount}).
              Regenerate to include the latest leads.
            </p>
          )}
        </section>
      )}

      {summaryError && (
        <p role="alert" className="text-[0.8125rem] font-semibold text-danger">
          {summaryError}
        </p>
      )}

      {error && (
        <p role="alert" className="text-sm font-semibold text-danger">
          {error}
        </p>
      )}

      {confirmingDelete ? (
        <div className="fade flex flex-wrap items-center justify-between gap-2 rounded-[18px] border border-danger/35 bg-danger/10 px-4 py-3 text-sm">
          <p className="font-bold text-text">
            Delete this event?{" "}
            {leadCount > 0 && <span className="font-medium">Its leads are kept.</span>}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="btn min-h-11 px-4 text-xs"
              onClick={() => setConfirmingDelete(false)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-danger-solid min-h-11 px-4 text-xs"
              onClick={remove}
            >
              Delete
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <a
              href={leadsLink(id)}
              className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full border border-hairline bg-panel-subtle pr-3.5 pl-3.5 text-[0.875rem] font-bold whitespace-nowrap text-text transition-colors duration-150 hover:border-border hover:bg-pill"
            >
              <span className="numeral text-[1.375rem] text-accent-text">{leadCount}</span>
              {leadCount === 1 ? "lead" : "leads"}
              <Icon name="arrowRight" className="size-4 text-muted" strokeWidth={2.2} />
            </a>

            <button
              type="button"
              className="btn min-h-11 shrink-0 px-3 text-xs"
              disabled={summaryBusy || leadCount === 0}
              title={
                leadCount === 0
                  ? "Add or scan a lead for this event first"
                  : aiSummary
                    ? "Regenerate AI event summary"
                    : "Generate AI post-event summary"
              }
              onClick={() => void generateSummary()}
            >
              <Icon
                name={summaryBusy ? "rotateCw" : "sparkles"}
                className={`size-4 text-accent-text ${summaryBusy ? "animate-spin" : ""}`}
                strokeWidth={2}
              />
              {summaryBusy ? "Summarizing..." : aiSummary ? "Refresh" : "AI summary"}
            </button>
          </div>

          <div className="ml-auto flex shrink-0 items-center gap-0.5">
            {aiSummary && (
              <button
                type="button"
                className="icon-btn size-11"
                aria-label={`Clear summary for ${name}`}
                title="Clear summary"
                onClick={clearSummary}
              >
                <Icon name="x" className="size-4" strokeWidth={2.2} />
              </button>
            )}

            <button
              type="button"
              className="icon-btn size-11"
              aria-label={`Edit ${name}`}
              title="Edit"
              onClick={onEdit}
            >
              <Icon name="pencil" className="size-4.5" strokeWidth={2} />
            </button>
            <button
              type="button"
              className="icon-btn size-11 hover:bg-danger/12 hover:text-danger"
              aria-label={`Delete ${name}`}
              title="Delete"
              onClick={() => setConfirmingDelete(true)}
            >
              <Icon name="trash" className="size-4.5" strokeWidth={2} />
            </button>
          </div>
        </div>
      )}
    </li>
  );
}
