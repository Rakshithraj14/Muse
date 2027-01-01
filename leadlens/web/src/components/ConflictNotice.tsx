import type { Lead, LeadEvent, LeadStatus } from "@leadlens/shared";
import { useState } from "react";
import { STATUS_LABELS } from "../core/lead-status";
import type { Conflict } from "../core/sync/sync-state";
import { titleOf, useEvents, useLeads } from "../leads";
import { sync, useSyncStatus } from "../sync";

const LABELS: Record<string, string> = {
  name: "Name",
  phone: "Phone",
  email: "Email",
  company: "Company",
  website: "Website",
  notes: "Notes",
  status: "Status",
  eventId: "Event",
  followUpDate: "Follow-up date",
  scoreRating: "AI rating",
  scorePoints: "AI score",
  scoreWhy: "AI reason",
  scorePitch: "AI pitch",
  scoreBreakdown: "Score breakdown",
  scoreProfileHash: "Scored profile",
  date: "Date",
  location: "Location",
};

/** Asks about edits that lost to another device, one at a time. */
export function ConflictNotice() {
  const status = useSyncStatus();
  const leads = useLeads();
  const events = useEvents();
  const [error, setError] = useState("");
  const conflict = status?.user && status.conflicts[0];
  if (!conflict) return null;

  const saved = (conflict.table === "leads" ? leads : events).find(({ id }) => id === conflict.id);
  const title = titleFor(conflict, saved);
  const words = WORDS[conflict.kind];

  function decide(again: boolean) {
    try {
      sync!.resolve(conflict as Conflict, again);
      setError("");
    } catch {
      setError("This could not be saved. Browser storage may be full or blocked.");
    }
  }

  const showValue = (key: string, value: unknown) => {
    if (value === null || value === undefined || value === "") return "Empty";
    if (key === "status") return STATUS_LABELS[value as LeadStatus];
    if (key === "scoreBreakdown" && Array.isArray(value)) return `${value.length} criteria`;
    return key === "eventId" ? (events.find(({ id }) => id === value)?.name ?? "Deleted event") : String(value);
  };

  return (
    <section
      aria-label="Changed on another device"
      className="mx-auto mb-5 max-w-[44rem] space-y-3.5 rounded-[22px] border border-warning/40 bg-warning/8 p-4"
    >
      <div role="status" className="wrap-anywhere">
        <p className="line-clamp-2 font-heading text-[1.0625rem] font-extrabold text-text">{words.heading(title)}</p>
        <p className="mt-0.5 text-[0.875rem] text-body">
          {words.body}
          {conflict.kind === "kept" && conflict.table === "events" && " Its leads were taken out of it."}
        </p>
      </div>
      {conflict.kind === "changed" && (
        <dl className="space-y-3 rounded-[18px] border border-hairline bg-panel p-4 text-[0.875rem]">
          {Object.entries(conflict.mine).map(([key, mine]) => (
            <div key={key} className="space-y-1">
              <dt className="font-medium text-muted">{LABELS[key] ?? key}</dt>
              <dd className="grid gap-x-4 gap-y-1 whitespace-pre-line wrap-anywhere text-text sm:grid-cols-2">
                <span>
                  <span className="font-medium text-muted">Saved: </span>
                  {showValue(key, (saved as unknown as Record<string, string | number | null>)?.[key])}
                </span>
                <span>
                  <span className="font-medium text-muted">Yours: </span>
                  <strong className="font-bold">{showValue(key, mine)}</strong>
                </span>
              </dd>
            </div>
          ))}
        </dl>
      )}
      {error && (
        <p role="alert" className="text-sm font-semibold text-danger">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn min-h-11 px-4 text-sm" onClick={() => decide(false)}>
          {words.keep}
        </button>
        <button type="button" className="btn min-h-11 px-4 text-sm" onClick={() => decide(true)}>
          {words.again}
        </button>
        {status.conflicts.length > 1 && (
          <p className="ml-auto text-[0.8125rem] font-medium text-muted">{status.conflicts.length - 1} more</p>
        )}
      </div>
    </section>
  );
}

const WORDS = {
  changed: {
    heading: (title: string) => `${title} was also changed on another device`,
    body: "The newer version is saved. Your version is below.",
    keep: "Keep saved version",
    again: "Use my version",
  },
  deleted: {
    heading: (title: string) => `${title} was deleted on another device`,
    body: "You had changed it here in the meantime.",
    keep: "Leave it deleted",
    again: "Restore with my changes",
  },
  kept: {
    heading: (title: string) => `${title} was not deleted`,
    body: "It was changed on another device after you last saw it here.",
    keep: "Keep it",
    again: "Delete anyway",
  },
};

function titleFor(conflict: Conflict, saved: Lead | LeadEvent | undefined): string {
  const item = conflict.kind === "deleted" ? conflict.item : saved;
  if (!item) return conflict.table === "leads" ? "A lead" : "An event";
  return conflict.table === "leads" ? titleOf(item as Lead) : (item as LeadEvent).name;
}
