import type { LeadVoiceNote } from "@leadlens/shared";
import { MAX_VOICE_NOTES_PER_LEAD } from "@leadlens/shared/schemas";
import { useEffect, useId, useRef, useState } from "react";
import { newVoiceNotes } from "../core/lead-fields";
import { useDictation } from "../speech";
import { Icon } from "./Icon";

const QUICK_LABELS = ["Booth chat", "Pricing", "Demo", "Decision maker", "Next step"] as const;

const timeFormat = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

interface VoiceNotesPanelProps {
  notes: readonly LeadVoiceNote[] | null | undefined;
  onChange: (next: LeadVoiceNote[] | null) => void;
  /** Compact inline mode used on lead cards to add/view quickly. */
  compact?: boolean;
  /** Told about a note that is written but not added yet, so that saving the form keeps it. */
  onPending?: (notes: LeadVoiceNote[]) => void;
  /** False while the parent hides it. Nobody would notice that it still listens. */
  open?: boolean;
}

/**
 * Multiple timestamped voice notes per lead. Each note is stored as text (no audio kept)
 * and feeds context directly into follow-up email and WhatsApp drafts.
 */
export function VoiceNotesPanel({ notes, onChange, compact = false, onPending, open = true }: VoiceNotesPanelProps) {
  const id = useId();
  const list = notes ?? [];
  const [draftText, setDraftText] = useState("");
  const [label, setLabel] = useState("");
  const [error, setError] = useState("");
  const textRef = useRef<HTMLTextAreaElement>(null);
  const { listening, message, start, stop, cancel } = useDictation((text) => {
    setDraftText(text);
    setError("");
  });

  useEffect(() => {
    if (listening && textRef.current) {
      textRef.current.scrollTop = textRef.current.scrollHeight;
    }
  }, [listening, draftText]);

  useEffect(() => onPending?.(newVoiceNotes(draftText, label)), [draftText, label]);

  useEffect(() => {
    if (!open) stop();
  }, [open]);

  const atLimit = list.length >= MAX_VOICE_NOTES_PER_LEAD;

  function addNote() {
    // Ends at once: words that arrive later would fill the emptied field again.
    cancel();
    const added = newVoiceNotes(draftText, label);
    if (added.length === 0) {
      setError("Speak or type a voice note before adding it.");
      return;
    }
    if (list.length + added.length > MAX_VOICE_NOTES_PER_LEAD) {
      setError(`Limit reached (${MAX_VOICE_NOTES_PER_LEAD} voice notes per lead). Delete one first.`);
      return;
    }
    try {
      onChange([...list, ...added]);
      setDraftText("");
      setLabel("");
      setError("");
    } catch {
      setError("Could not save voice note. Browser storage may be full or blocked.");
    }
  }

  function removeNote(noteId: string) {
    try {
      const next = list.filter((note) => note.id !== noteId);
      onChange(next.length > 0 ? next : null);
      setError("");
    } catch {
      setError("Could not remove voice note. Browser storage may be full or blocked.");
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <label htmlFor={id} className={compact ? "text-[0.75rem] font-bold tracking-[0.04em] text-muted uppercase" : "label"}>
            Voice notes
          </label>
          <span className="chip border-hairline bg-panel-subtle px-2 py-0.5 text-[0.6875rem] tabular-nums text-muted">
            {list.length}
          </span>
        </div>
        <span className="text-[0.75rem] text-muted">Used in follow-up drafts</span>
      </div>

      {list.length > 0 ? (
        <ul className="space-y-2" aria-label="Saved voice notes">
          {list.map((note) => (
            <li
              key={note.id}
              className="flex items-start justify-between gap-2.5 rounded-[16px] border border-hairline bg-panel-subtle px-3.5 py-2.5"
            >
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  {note.label && (
                    <span className="chip border-accent-text/30 bg-accent-soft px-2 py-0.5 text-[0.6875rem] text-accent-text">
                      {note.label}
                    </span>
                  )}
                  <span className="text-[0.7rem] font-semibold text-muted tabular-nums">
                    {formatNoteTime(note.createdAt)}
                  </span>
                </div>
                <p className="text-[0.875rem] leading-relaxed whitespace-pre-line break-words text-body">
                  {note.text}
                </p>
              </div>
              <button
                type="button"
                className="icon-btn -mr-1.5 size-9 hover:bg-danger/12 hover:text-danger"
                aria-label={`Delete voice note${note.label ? ` ${note.label}` : ""}`}
                title="Delete voice note"
                onClick={() => removeNote(note.id)}
              >
                <Icon name="trash" className="size-4" strokeWidth={2} />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-[16px] border border-dashed border-hairline bg-panel-subtle/60 px-3.5 py-2.5 text-[0.8125rem] text-muted">
          No voice notes yet. Capture separate moments (pricing, timeline, objections) so follow-ups reference what mattered.
        </p>
      )}

      <div
        className={`rounded-[18px] border bg-input p-2.5 transition-[border-color,box-shadow] duration-150 focus-within:border-accent-text focus-within:shadow-[0_0_0_3px_var(--accent-ring)] ${
          listening ? "border-accent-text" : "border-border hover:border-muted"
        }`}
      >
        <div className="mb-2 flex flex-wrap gap-1.5 px-1">
          {QUICK_LABELS.map((preset) => {
            const active = label === preset;
            return (
              <button
                key={preset}
                type="button"
                aria-pressed={active}
                onClick={() => setLabel(active ? "" : preset)}
                className="min-h-8 cursor-pointer rounded-full border border-hairline bg-panel px-2.5 py-1 text-[0.6875rem] font-bold text-muted transition-colors hover:border-border hover:text-text aria-pressed:border-accent aria-pressed:bg-accent-soft aria-pressed:text-accent-text"
              >
                {preset}
              </button>
            );
          })}
        </div>

        <textarea
          ref={textRef}
          id={id}
          rows={2}
          disabled={atLimit}
          placeholder="Tap the mic or type a separate voice note..."
          className="block w-full resize-none bg-transparent px-1.5 text-[0.9rem] font-medium text-text outline-none placeholder:font-normal placeholder:text-muted/80 disabled:opacity-50"
          value={draftText}
          onChange={(event) => {
            cancel();
            setDraftText(event.target.value);
            setError("");
          }}
        />

        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 pl-1.5">
          <div className="flex min-w-0 items-center gap-2 text-[0.75rem] font-semibold">
            {listening ? (
              <>
                <span aria-hidden="true" className="voice-bars text-accent-text">
                  <span />
                  <span />
                  <span />
                  <span />
                </span>
                <span className="text-text">Listening...</span>
              </>
            ) : (
              <span className="text-muted">Only the text is saved</span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={atLimit}
              aria-label={listening ? "Stop recording voice note" : "Record voice note"}
              onClick={() => (listening ? stop() : start(draftText))}
              className={`inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full transition-[background-color,color,transform] duration-150 active:scale-[0.92] disabled:cursor-not-allowed disabled:opacity-40 ${
                listening
                  ? "bg-accent text-on-accent hover:bg-accent-hover"
                  : "bg-pill text-accent-text hover:bg-accent-soft"
              }`}
            >
              <Icon name={listening ? "stop" : "mic"} className="size-4.5" strokeWidth={2} />
            </button>
            <button
              type="button"
              disabled={atLimit || !draftText.trim()}
              onClick={addNote}
              className="btn min-h-10 px-3.5 text-xs disabled:opacity-40"
            >
              <Icon name="plus" className="size-3.5" strokeWidth={2.4} />
              Add note
            </button>
          </div>
        </div>
      </div>

      {(error || message) && (
        <p role="alert" className="flex items-start gap-1.5 text-[0.8125rem] font-semibold text-warning">
          <Icon name="alertCircle" className="mt-0.5 size-4 shrink-0" strokeWidth={2} />
          {error || message}
        </p>
      )}
    </div>
  );
}

function formatNoteTime(iso: string): string {
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return "Saved";
  return timeFormat.format(new Date(parsed));
}
