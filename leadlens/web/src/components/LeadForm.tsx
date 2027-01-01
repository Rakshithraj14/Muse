import type { ContactFields, Lead, LeadVoiceNote } from "@leadlens/shared";
import { MAX_VOICE_NOTES_PER_LEAD } from "@leadlens/shared/schemas";
import { useEffect, useState, type FormEvent } from "react";
import { findDuplicates, type Duplicate } from "../core/duplicates";
import { sortEvents } from "../core/events";
import { hasContactField, type LeadFields } from "../core/lead-fields";
import { STATUS_OPTIONS } from "../core/lead-status";
import { addDays, todayDay } from "../core/reminders";
import { leadStore, useEvents } from "../leads";
import { DuplicateNotice } from "./DuplicateNotice";
import { EventDialog } from "./EventDialog";
import { Icon } from "./Icon";
import { NotesField } from "./NotesField";
import { PillSelect, type PillSelectOption } from "./PillSelect";
import { VoiceNotesPanel } from "./VoiceNotesPanel";

const FIELDS: ReadonlyArray<{
  key: keyof ContactFields;
  label: string;
  type: string;
  placeholder: string;
}> = [
  { key: "name", label: "Name", type: "text", placeholder: "Meera Nair" },
  { key: "phone", label: "Phone", type: "tel", placeholder: "+91 98450 12345" },
  { key: "email", label: "Email", type: "email", placeholder: "name@company.com" },
  { key: "company", label: "Company", type: "text", placeholder: "Northline Textiles" },
  // Cards print addresses without "https://", which type="url" would reject.
  { key: "website", label: "Website", type: "text", placeholder: "www.company.com" },
];

interface LeadFormProps {
  initial: LeadFields;
  /** The saved lead that is being edited, if any. */
  editing?: Lead;
  submitLabel: string;
  cancelLabel: string;
  /** The parts of `initial` that the user typed, which are not tagged as scanned. */
  typed?: Partial<LeadFields>;
  /** Told about every change, for a parent that has to outlive the form. */
  onChange?: (fields: LeadFields) => void;
  /** Optional AI-suggested contact fields and pitch to merge into blank fields without overwriting edits. */
  aiPatch?: { version: number; contact: ContactFields; pitch?: string } | null;
  /** Animates populated OCR fields into place and tags them until edited. */
  revealScanned?: boolean;
  /**
   * `into` is a saved lead of the same person that the user chose to add these details to.
   * May throw when the browser refuses to store the lead.
   */
  onSave: (fields: LeadFields, into: Lead | null) => void;
  onCancel: () => void;
}

export function LeadForm({
  initial,
  editing,
  submitLabel,
  cancelLabel,
  typed = {},
  onChange,
  aiPatch = null,
  revealScanned = false,
  onSave,
  onCancel,
}: LeadFormProps) {
  const [draft, setDraft] = useState(initial);
  const [scanned, setScanned] = useState<Set<keyof ContactFields>>(() => {
    const found = new Set<keyof ContactFields>();
    if (revealScanned) {
      for (const { key } of FIELDS) {
        if (initial[key].trim() && !(key in typed)) found.add(key);
      }
    }
    return found;
  });
  const [error, setError] = useState("");
  const [duplicates, setDuplicates] = useState<Duplicate[]>([]);
  const [addingEvent, setAddingEvent] = useState(false);
  const [posterDropped, setPosterDropped] = useState(false);
  const events = useEvents();
  const [pendingNotes, setPendingNotes] = useState<LeadVoiceNote[]>([]);
  /** With the voice note that is written but not added yet. */
  const filled: LeadFields =
    pendingNotes.length > 0 ? { ...draft, voiceNotes: [...(draft.voiceNotes ?? []), ...pendingNotes] } : draft;

  useEffect(() => onChange?.(filled), [draft, pendingNotes]);

  useEffect(() => {
    if (!aiPatch) return;
    setDraft((current) => {
      let changed = false;
      const next: LeadFields = { ...current };
      for (const { key } of FIELDS) {
        const candidate = aiPatch.contact[key]?.trim();
        if (!next[key].trim() && candidate) {
          next[key] = candidate;
          changed = true;
        }
      }
      const pitch = aiPatch.pitch?.trim();
      if (pitch && !next.notes.includes(pitch)) {
        next.notes = [next.notes.trim(), `AI pitch: ${pitch}`].filter(Boolean).join("\n\n");
        changed = true;
      }
      return changed ? next : current;
    });
    setError("");
  }, [aiPatch?.version]);

  function change(edits: Partial<LeadFields>) {
    setDraft((current) => ({ ...current, ...edits }));
    setError("");
    setDuplicates([]);
  }

  function changeContact(key: keyof ContactFields, value: string) {
    change({ [key]: value });
    if (!scanned.has(key)) return;
    setScanned((current) => {
      const next = new Set(current);
      next.delete(key);
      return next;
    });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!hasContactField(draft)) {
      setError("Fill in at least one contact field before saving.");
      return;
    }
    const found = findDuplicates(leadStore.list(), draft, editing);
    if (found.length > 0) setDuplicates(found);
    else save(null);
  }

  function save(into: Lead | null) {
    if ((filled.voiceNotes?.length ?? 0) > MAX_VOICE_NOTES_PER_LEAD) {
      setDuplicates([]);
      setError(`A lead can have ${MAX_VOICE_NOTES_PER_LEAD} voice notes. Delete some first.`);
      return;
    }
    try {
      onSave(filled, into);
    } catch {
      setError("This lead could not be saved. Browser storage may be full or blocked.");
    }
  }

  return (
    <form onSubmit={submit} noValidate className="panel space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        {FIELDS.map(({ key, label, type, placeholder }, index) => {
          const isPopulated = revealScanned && initial[key].trim().length > 0;
          const isTagged = scanned.has(key);
          const delay = revealScanned ? `${index * 65}ms` : undefined;

          return (
            <label
              key={key}
              className={`label ${index === 0 || index === FIELDS.length - 1 ? "sm:col-span-2" : ""} ${
                revealScanned ? "field-materialize" : ""
              }`}
              style={delay ? { animationDelay: delay } : undefined}
            >
              <span className="flex items-center justify-between gap-2">
                <span>{label}</span>
                {isTagged && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 text-[0.6875rem] font-bold tracking-[0.02em] text-accent-text">
                    <span aria-hidden="true" className="size-1.5 rounded-full bg-accent" />
                    Scanned
                  </span>
                )}
              </span>
              <input
                className={`field mt-1.5 ${isPopulated ? "field-materialize-input" : ""}`}
                style={isPopulated && delay ? { animationDelay: delay } : undefined}
                type={type}
                autoComplete="off"
                placeholder={placeholder}
                aria-invalid={Boolean(error && !hasContactField(draft))}
                value={draft[key]}
                onChange={(event) => changeContact(key, event.target.value)}
              />
            </label>
          );
        })}
      </div>

      <NotesField
        className={revealScanned ? "field-materialize" : ""}
        style={revealScanned ? { animationDelay: `${FIELDS.length * 65}ms` } : undefined}
        value={draft.notes}
        onChange={(notes) => change({ notes })}
      />

      <div className="rounded-[20px] border border-hairline bg-panel-subtle/40 p-3.5">
        <VoiceNotesPanel
          notes={draft.voiceNotes}
          onChange={(voiceNotes) => change({ voiceNotes })}
          onPending={setPendingNotes}
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          label="Status"
          value={draft.status}
          options={STATUS_OPTIONS}
          dot
          onChange={(status) => change({ status })}
        />
        <SelectField
          label="Event"
          options={[
            { value: "", label: "No event" },
            ...sortEvents(events).map(({ id, name }) => ({ value: id, label: name })),
            { value: NEW_EVENT, label: "New event..." },
          ]}
          value={events.some(({ id }) => id === draft.eventId) ? draft.eventId! : ""}
          onChange={(value) => {
            if (value === NEW_EVENT) setAddingEvent(true);
            else change({ eventId: value || null });
          }}
        />
      </div>

      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label htmlFor="lead-follow-up-date" className="label">
            Follow-up date
          </label>
          {draft.followUpDate && (
            <button
              type="button"
              className="btn btn-quiet min-h-9 px-3 text-xs"
              onClick={() => change({ followUpDate: null })}
            >
              Clear date
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            id="lead-follow-up-date"
            type="date"
            className="field min-h-11 max-w-52 tabular-nums"
            value={draft.followUpDate ?? ""}
            onChange={(event) => change({ followUpDate: event.target.value || null })}
          />
          {[
            { label: "Tomorrow", days: 1 },
            { label: "+3 days", days: 3 },
            { label: "+1 week", days: 7 },
          ].map(({ label, days }) => {
            const target = addDays(todayDay(), days);
            const active = draft.followUpDate === target;
            return (
              <button
                key={label}
                type="button"
                aria-pressed={active}
                className="btn min-h-10 px-3 text-xs aria-pressed:border-accent aria-pressed:bg-accent-soft aria-pressed:text-accent-text"
                onClick={() => change({ followUpDate: target })}
              >
                {label}
              </button>
            );
          })}
          <button
            type="button"
            aria-pressed={Boolean(draft.isFavorite)}
            className="btn min-h-10 px-3 text-xs aria-pressed:border-warning/50 aria-pressed:bg-warning/15 aria-pressed:text-warning"
            onClick={() => change({ isFavorite: !draft.isFavorite })}
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              className="size-3.5 shrink-0"
              fill={draft.isFavorite ? "currentColor" : "none"}
              stroke="currentColor"
              strokeWidth={2.2}
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="m12 2 3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" />
            </svg>
            {draft.isFavorite ? "Starred" : "Star"}
          </button>
        </div>
      </div>

      {posterDropped && (
        <p role="status" className="text-[0.8125rem] font-semibold text-warning">
          The event was created without its poster because poster storage is full.
        </p>
      )}

      {addingEvent && (
        <EventDialog
          onSaved={(event, dropped) => {
            change({ eventId: event.id });
            setPosterDropped(dropped);
            setAddingEvent(false);
          }}
          onCancel={() => setAddingEvent(false)}
        />
      )}

      {error && (
        <p
          role="alert"
          className="flex items-start gap-2 rounded-[18px] border border-danger/35 bg-danger/10 px-4 py-3 text-sm font-semibold text-danger"
        >
          <Icon name="alertCircle" className="mt-0.5 size-4 shrink-0" />
          {error}
        </p>
      )}

      {duplicates.length > 0 ? (
        <DuplicateNotice
          duplicates={duplicates}
          draft={filled}
          editing={Boolean(editing)}
          onCombine={save}
          onKeepBoth={() => save(null)}
          onBack={() => setDuplicates([])}
        />
      ) : (
        <div className="flex gap-3 pt-2">
          <button type="submit" className="btn btn-primary flex-1">
            <Icon name="check" className="size-4.5" strokeWidth={2.4} />
            {submitLabel}
          </button>
          <button type="button" className="btn" onClick={onCancel}>
            {cancelLabel}
          </button>
        </div>
      )}
    </form>
  );
}

/** Not an id: those are hexadecimal. */
const NEW_EVENT = "new";

interface SelectFieldProps<Value extends string> {
  label: string;
  value: Value;
  options: ReadonlyArray<PillSelectOption<Value>>;
  dot?: boolean;
  onChange: (value: Value) => void;
}

/** Not a <label>: that would pass clicks in the open menu on to the trigger. */
function SelectField<Value extends string>({ label, ...select }: SelectFieldProps<Value>) {
  return (
    <div className="min-w-0 space-y-1.5">
      <span aria-hidden="true" className="label">
        {label}
      </span>
      <PillSelect label={label} fill className="field field-pill" {...select} />
    </div>
  );
}
