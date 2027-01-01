import type { Lead } from "@leadlens/shared";
import { voiceNotesForMessage } from "@leadlens/shared/messages";
import { useEffect, useRef } from "react";
import { combineLead, type Duplicate } from "../core/duplicates";
import { CONTACT_KEYS, type LeadFields } from "../core/lead-fields";
import { STATUS_LABELS } from "../core/lead-status";
import { titleOf, useEvents } from "../leads";
import { Icon } from "./Icon";

interface DuplicateNoticeProps {
  duplicates: readonly Duplicate[];
  /** What is about to be saved. */
  draft: LeadFields;
  /** True when a saved lead is being edited, which then becomes part of the other one. */
  editing: boolean;
  onCombine: (lead: Lead) => void;
  onKeepBoth: () => void;
  onBack: () => void;
}

/** Shown instead of saving a second lead for the same person. */
export function DuplicateNotice(props: DuplicateNoticeProps) {
  const { duplicates, draft, editing, onCombine, onKeepBoth, onBack } = props;
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    ref.current?.focus();
    ref.current?.scrollIntoView({ block: "nearest" });
  }, []);

  return (
    <div
      ref={ref}
      role="alertdialog"
      aria-label="Already in your leads"
      tabIndex={-1}
      className="fade scroll-mb-32 space-y-4 rounded-[22px] border border-warning/40 bg-warning/8 p-4 outline-none"
      onKeyDown={(event) => {
        if (event.key === "Escape") onBack();
      }}
    >
      <div>
        <p className="font-heading text-[1.0625rem] font-extrabold text-text">Already in your leads</p>
        <p className="mt-0.5 text-[0.875rem] text-body">
          {duplicates.length === 1
            ? "Someone with this contact is saved."
            : `${duplicates.length} saved leads share this contact.`}
        </p>
      </div>

      {duplicates.map(({ lead, matches }) => (
        <div key={lead.id} className="space-y-3 rounded-[18px] border border-hairline bg-panel p-4">
          <div className="wrap-anywhere">
            <p className="font-bold text-text">{titleOf(lead)}</p>
            <p className="text-[0.8125rem] font-medium text-muted">
              Same {matches.join(" and ")}
              {lead.company && lead.company !== titleOf(lead) && `, ${lead.company}`}
            </p>
          </div>
          <Changes lead={lead} draft={draft} />
          <button
            type="button"
            className="btn btn-primary w-full whitespace-normal"
            onClick={() => onCombine(lead)}
          >
            <Icon name="check" className="size-4.5" strokeWidth={2.4} />
            {editing ? "Merge into this lead" : "Update this lead"}
          </button>
        </div>
      ))}

      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn min-h-11 flex-1 px-4 text-sm" onClick={onKeepBoth}>
          {editing ? "Keep both" : "Save separately"}
        </button>
        <button type="button" className="btn btn-quiet flex-1 text-sm" onClick={onBack}>
          Keep editing
        </button>
      </div>
    </div>
  );
}

const LABELS: Record<(typeof CONTACT_KEYS)[number], string> = {
  name: "Name",
  phone: "Phone",
  email: "Email",
  company: "Company",
  website: "Website",
};

/** Lists what the saved lead would gain or lose, so nothing is replaced unseen. */
function Changes({ lead, draft }: { lead: Lead; draft: LeadFields }) {
  const events = useEvents();
  const next = combineLead(lead, draft);
  const eventName = (id: string | null) => events.find((event) => event.id === id)?.name ?? "";
  const savedNotes = new Set(lead.voiceNotes?.map(({ id }) => id));
  const newNotes = next.voiceNotes?.filter(({ id }) => !savedNotes.has(id));
  const changes = [
    ...CONTACT_KEYS.map((key) => ({ label: LABELS[key], from: lead[key], to: next[key] })),
    { label: "Status", from: STATUS_LABELS[lead.status], to: STATUS_LABELS[next.status] },
    { label: "Event", from: eventName(lead.eventId), to: eventName(next.eventId) },
    // Notes are only ever added to.
    { label: "Notes", from: "", to: next.notes === lead.notes ? "" : draft.notes.trim() },
    { label: "Voice notes", from: "", to: voiceNotesForMessage(newNotes) },
  ].filter(({ from, to }) => to && from !== to);

  if (changes.length === 0) {
    return <p className="text-[0.8125rem] text-muted">Nothing new to add. It stays as it is.</p>;
  }
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[0.8125rem]">
      {changes.map(({ label, from, to }) => (
        <div key={label} className="contents">
          <dt className="font-medium text-muted">{label}</dt>
          <dd className="font-semibold wrap-anywhere text-text">
            {from && <del className="mr-2 font-medium text-muted">{from}</del>}
            <ins className="no-underline">{to}</ins>
          </dd>
        </div>
      ))}
    </dl>
  );
}
