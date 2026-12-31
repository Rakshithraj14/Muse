import type { LeadEvent } from "@leadlens/shared";
import { useId, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { checkEvent, dayOf, type EventFields } from "../core/events";
import { eventStore } from "../leads";
import { createPoster, type Photo } from "../photo";
import { Icon } from "./Icon";
import { PhotoPicker } from "./PhotoPicker";

interface EventDialogProps {
  /** The event to change; a new one is made without it. */
  event?: LeadEvent | undefined;
  /** `posterDropped` is set when there was no room to keep the poster. */
  onSaved: (event: LeadEvent, posterDropped: boolean) => void;
  onCancel: () => void;
}

/** Shown above the page, so a lead that is being filled in stays as it is. */
export function EventDialog({ event, onSaved, onCancel }: EventDialogProps) {
  const id = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [fields, setFields] = useState<EventFields>(
    () => event ?? { name: "", date: dayOf(new Date()), location: "" },
  );
  const [errors, setErrors] = useState<ReturnType<typeof checkEvent>>({});
  const [posterError, setPosterError] = useState("");
  const [saveError, setSaveError] = useState("");

  // Closing before the dialog is removed gives the focus back to the button that opened it.
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  function change(edits: Partial<EventFields>) {
    setFields((current) => ({ ...current, ...edits }));
    setErrors({});
    setSaveError("");
  }

  function pickPoster(photo: Photo) {
    const poster = createPoster(photo);
    if (poster) change({ poster });
    else setPosterError("This picture could not be made small enough. Try another one.");
  }

  function save(submit: FormEvent) {
    submit.preventDefault();
    // React passes events on to the lead form behind the dialog, which would save the lead.
    submit.stopPropagation();
    const found = checkEvent(fields);
    setErrors(found);
    const firstWrong = found.name ? "name" : found.date ? "date" : null;
    if (firstWrong) {
      document.getElementById(`${id}-${firstWrong}`)?.focus();
      return;
    }
    try {
      // An event deleted in another tab meanwhile is saved as a new one.
      const saved = (event && eventStore.update(event.id, onLatest(event, fields))) ?? eventStore.add(fields);
      onSaved(saved, Boolean(fields.poster && !saved.poster));
    } catch {
      setSaveError("This event could not be saved. Browser storage may be full or blocked.");
    }
  }

  return createPortal(
    <dialog
      ref={dialogRef}
      aria-labelledby={`${id}-title`}
      className="sheet"
      onCancel={(cancelled) => {
        // File inputs inside send a cancel event of their own.
        if (cancelled.target !== cancelled.currentTarget) return;
        cancelled.preventDefault();
        onCancel();
      }}
    >
      <form noValidate className="space-y-4" onSubmit={save}>
        <h2 id={`${id}-title`} className="text-[1.5rem]">
          {event ? "Edit event" : "New event"}
        </h2>

        <div>
          <label htmlFor={`${id}-name`} className="label">
            Name
          </label>
          <input
            id={`${id}-name`}
            className="field mt-1.5"
            autoComplete="off"
            autoFocus
            placeholder="India Textile Expo"
            aria-invalid={Boolean(errors.name)}
            aria-describedby={errors.name ? `${id}-name-error` : undefined}
            value={fields.name}
            onChange={({ target }) => change({ name: target.value })}
          />
          <FieldError id={`${id}-name-error`} message={errors.name} />
        </div>

        <div className="grid gap-4 min-[360px]:grid-cols-2">
          <div>
            <label htmlFor={`${id}-date`} className="label">
              Date
            </label>
            <input
              id={`${id}-date`}
              type="date"
              className="field mt-1.5"
              aria-invalid={Boolean(errors.date)}
              aria-describedby={errors.date ? `${id}-date-error` : undefined}
              value={fields.date}
              onChange={({ target }) => change({ date: target.value })}
            />
            <FieldError id={`${id}-date-error`} message={errors.date} />
          </div>
          <div>
            <label htmlFor={`${id}-location`} className="label">
              Location
            </label>
            <input
              id={`${id}-location`}
              className="field mt-1.5"
              autoComplete="off"
              placeholder="Surat"
              value={fields.location}
              onChange={({ target }) => change({ location: target.value })}
            />
          </div>
        </div>

        <div>
          <p className="label">
            Poster <span className="font-medium text-muted">(optional)</span>
          </p>
          <div className="mt-1.5 flex items-center gap-3">
            {fields.poster && (
              <img
                src={fields.poster}
                alt="Event poster"
                className="h-24 w-18 shrink-0 rounded-[14px] border border-hairline object-cover"
              />
            )}
            <PhotoPicker
              label={fields.poster ? "Change" : "Add poster photo"}
              onPick={pickPoster}
              onError={setPosterError}
            />
            {fields.poster && (
              <button
                type="button"
                className="icon-btn size-11"
                aria-label="Remove poster"
                onClick={() => change({ poster: undefined })}
              >
                <Icon name="trash" className="size-4.5" strokeWidth={2} />
              </button>
            )}
          </div>
          <FieldError message={posterError} />
        </div>

        {saveError && <FieldError message={saveError} />}

        <div className="flex gap-3 pt-2">
          <button type="submit" className="btn btn-primary flex-1">
            <Icon name="check" className="size-4.5" strokeWidth={2.4} />
            {event ? "Save changes" : "Create event"}
          </button>
          <button type="button" className="btn" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </form>
    </dialog>,
    document.body,
  );
}

/** Keeps what changed meanwhile, in another tab or through sync, in fields the user left alone. */
function onLatest(opened: LeadEvent, fields: EventFields): EventFields {
  const latest = eventStore.list().find(({ id }) => id === opened.id) ?? opened;
  const pick = <Key extends keyof EventFields>(key: Key) =>
    fields[key] === opened[key] ? latest[key] : fields[key];
  return {
    name: pick("name")!,
    date: pick("date")!,
    location: pick("location")!,
    poster: pick("poster"),
  };
}

function FieldError({ id, message }: { id?: string; message: string | undefined }) {
  if (!message) return null;
  return (
    <p id={id} role="alert" className="mt-1.5 flex items-start gap-1.5 text-[0.8125rem] font-semibold text-danger">
      <Icon name="alertCircle" className="mt-0.5 size-4" strokeWidth={2} />
      {message}
    </p>
  );
}
