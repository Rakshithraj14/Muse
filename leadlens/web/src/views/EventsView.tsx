import type { LeadEvent } from "@leadlens/shared";
import { useState } from "react";
import { EventDialog } from "../components/EventDialog";
import { Icon } from "../components/Icon";
import { SectionTabs } from "../components/SectionTabs";
import { dayOf, sortEvents } from "../core/events";
import { eventStore, leadStore, useEvents, useLeads } from "../leads";
import { leadsLink } from "../route";

const monthFormat = new Intl.DateTimeFormat(undefined, { month: "short" });
const dateFormat = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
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
            Create the fair or conference you are at. Cards you scan that day are added to it for
            you.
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
  const { id, name, location, poster } = event;
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [error, setError] = useState("");
  // Without a time, the browser would read the day as UTC and may show the one before.
  const day = new Date(`${event.date}T00:00`);
  const isToday = event.date === dayOf(new Date());

  function remove() {
    try {
      leadStore.leaveEvent(id);
      eventStore.remove(id);
    } catch {
      setConfirmingDelete(false);
      setError("This event could not be deleted. Browser storage may be blocked.");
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
          {isToday && (
            <span className="chip mb-0.5 border-accent bg-accent px-2.5 py-0.5 text-[0.6875rem] text-on-accent">
              Today
            </span>
          )}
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
        <div className="flex items-center gap-1">
          <a
            href={leadsLink(id)}
            className="mr-auto inline-flex min-h-11 items-center gap-2.5 rounded-full border border-hairline bg-panel-subtle pr-4 pl-4 text-[0.875rem] font-bold text-text transition-colors duration-150 hover:border-border hover:bg-pill"
          >
            <span className="numeral text-[1.375rem] text-accent-text">{leadCount}</span>
            {leadCount === 1 ? "lead" : "leads"}
            <Icon name="arrowRight" className="size-4 text-muted" strokeWidth={2.2} />
          </a>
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
      )}
    </li>
  );
}
