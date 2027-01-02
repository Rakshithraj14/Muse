import type { EventPosterExtraction, LeadEvent, ScanQuota } from "@leadlens/shared";
import { useId, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { consentStore, useConsent } from "../consent";
import { accountCacheKey, setAccountCache } from "../core/account-cache";
import { CardReview } from "../core/card-review";
import { checkEvent, dayOf, type EventFields } from "../core/events";
import { dataUrlToBase64 } from "../core/photo-upload";
import { ApiError } from "../core/sync/api-client";
import { eventStore } from "../leads";
import { createPoster, type Photo } from "../photo";
import { sync, useSyncStatus } from "../sync";
import { Icon } from "./Icon";
import { PhotoPicker } from "./PhotoPicker";

interface EventDialogProps {
  /** The event to change; a new one is made without it. */
  event?: LeadEvent | undefined;
  /** `posterDropped` is set when there was no room to keep the poster. */
  onSaved: (event: LeadEvent, posterDropped: boolean) => void;
  onCancel: () => void;
}

interface PosterDraftReview {
  name: string;
  date: string;
  location: string;
  unclear: Array<keyof EventPosterExtraction>;
  selected: Record<keyof EventPosterExtraction, boolean>;
}

/** Shown above the page, so a lead that is being filled in stays as it is. */
export function EventDialog({ event, onSaved, onCancel }: EventDialogProps) {
  const id = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const posterReviewRef = useRef(new CardReview());
  const account = useSyncStatus();
  const consent = useConsent();
  const user = account?.user ?? null;
  const hasAiConsent = Boolean(consent.aiPhotoConsentAt);

  const [fields, setFields] = useState<EventFields>(
    () => event ?? { name: "", date: dayOf(new Date()), location: "" },
  );
  /** High-resolution JPEG data URL kept only in memory for AI poster reading. */
  const [posterAiDataUrl, setPosterAiDataUrl] = useState<string | null>(event?.poster ?? null);
  const [errors, setErrors] = useState<ReturnType<typeof checkEvent>>({});
  const [posterError, setPosterError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [extracting, setExtracting] = useState(false);
  const [extractError, setExtractError] = useState("");
  const [askingConsent, setAskingConsent] = useState(false);
  const [review, setReview] = useState<PosterDraftReview | null>(null);
  const [quota, setQuota] = useState<ScanQuota | null>(null);

  // Closing before the dialog is removed gives the focus back to the button that opened it.
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => {
      posterReviewRef.current.leave();
      dialog?.close();
    };
  }, []);

  function change(edits: Partial<EventFields>) {
    setFields((current) => ({ ...current, ...edits }));
    setErrors({});
    setSaveError("");
  }

  function pickPoster(photo: Photo) {
    posterReviewRef.current.leave();
    setReview(null);
    setExtractError("");
    setAskingConsent(false);
    const poster = createPoster(photo);
    setPosterAiDataUrl(photo.previewUrl || poster || null);
    if (poster) {
      setPosterError("");
      change({ poster });
    } else {
      setPosterError("This picture could not be made small enough to save. You can still read it with AI.");
    }
  }

  function removePoster() {
    posterReviewRef.current.leave();
    setPosterAiDataUrl(null);
    setReview(null);
    setExtractError("");
    setAskingConsent(false);
    setPosterError("");
    change({ poster: undefined });
  }

  async function runPosterExtraction(skipConsentCheck = false) {
    if (!posterAiDataUrl) return;
    if (!user || !sync) {
      setExtractError("Sign in on Settings to extract event details from a poster with AI.");
      return;
    }
    const token = sync.getToken();
    if (!token) {
      setExtractError("Your session expired. Sign in again to read this poster with AI.");
      return;
    }
    if (!skipConsentCheck && !hasAiConsent) {
      setAskingConsent(true);
      setExtractError("");
      return;
    }
    const encoded = dataUrlToBase64(posterAiDataUrl);
    if (!encoded) {
      setExtractError("This poster image could not be encoded. Try a JPEG, PNG, or WebP photo.");
      return;
    }
    setAskingConsent(false);
    setExtracting(true);
    setExtractError("");
    const cacheKey = accountCacheKey(user.id, token);
    const outcome = await posterReviewRef.current.run((requestId) =>
      sync!.getApi().extractEventPoster(token, requestId, encoded),
    );
    if (!outcome.isCurrent) return;
    setExtracting(false);
    if ("error" in outcome) {
      const err = outcome.error;
      if (err instanceof ApiError && err.quota) {
        setQuota(err.quota);
        setAccountCache(cacheKey, "quota", err.quota);
      }
      setExtractError(
        err instanceof ApiError
          ? err.message
          : "Could not read this poster. Check your connection and try again.",
      );
      return;
    }
    const { event: extracted, unclear, quota: latestQuota } = outcome.result;
    setQuota(latestQuota);
    setAccountCache(cacheKey, "quota", latestQuota);
    if (!extracted.name && !extracted.date && !extracted.location) {
      setExtractError("No event name, date, or location stood out on this poster. Enter them manually.");
      return;
    }
    setReview({
      name: extracted.name,
      date: extracted.date,
      location: extracted.location,
      unclear,
      selected: {
        name: Boolean(extracted.name),
        date: Boolean(extracted.date),
        location: Boolean(extracted.location),
      },
    });
  }

  function applyReview() {
    if (!review) return;
    const edits: Partial<EventFields> = {};
    if (review.selected.name && review.name.trim()) edits.name = review.name.trim();
    if (review.selected.date && /^\d{4}-\d{2}-\d{2}$/.test(review.date)) edits.date = review.date;
    if (review.selected.location && review.location.trim()) edits.location = review.location.trim();
    change(edits);
    setReview(null);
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
          <p className="label">
            Poster <span className="font-medium text-muted">(optional)</span>
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-3">
            {(fields.poster || posterAiDataUrl) && (
              <img
                src={fields.poster ?? posterAiDataUrl ?? ""}
                alt="Event poster"
                className="h-24 w-18 shrink-0 rounded-[14px] border border-hairline object-cover"
              />
            )}
            <PhotoPicker
              label={fields.poster || posterAiDataUrl ? "Change poster" : "Add poster photo"}
              onPick={pickPoster}
              onError={setPosterError}
            />
            {(fields.poster || posterAiDataUrl) && (
              <button
                type="button"
                className="icon-btn size-11"
                aria-label="Remove poster"
                onClick={removePoster}
              >
                <Icon name="trash" className="size-4.5" strokeWidth={2} />
              </button>
            )}
          </div>
          <FieldError message={posterError} />

          {posterAiDataUrl && (
            <div className="mt-3 space-y-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className="btn min-h-10 px-4 text-xs"
                  disabled={extracting}
                  onClick={() => void runPosterExtraction()}
                >
                  <Icon
                    name={extracting ? "rotateCw" : "sparkles"}
                    className={`size-4 text-accent-text ${extracting ? "animate-spin" : ""}`}
                    strokeWidth={2}
                  />
                  {extracting ? "Reading poster..." : "Extract details with AI"}
                </button>
                {quota && quota.limit > 0 && (
                  <span className="text-[0.75rem] font-semibold text-muted tabular-nums">
                    {Math.max(0, quota.limit - quota.used)} AI scans left
                  </span>
                )}
              </div>

              {!user && !extractError && (
                <p className="text-[0.8125rem] text-muted">
                  AI poster extraction sends the photo for reading and requires a signed-in paid account.
                </p>
              )}

              {askingConsent && (
                <div className="fade space-y-2.5 rounded-[18px] border border-accent-text/35 bg-accent-soft p-3.5 text-[0.8125rem]">
                  <p className="font-bold text-text">Allow sending this poster photo to AI?</p>
                  <p className="text-body">
                    The photo is sent to our AI provider only to extract the event name, date, and
                    venue for you to review.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      className="btn btn-primary min-h-10 px-3.5 text-xs"
                      onClick={() => {
                        consentStore.grantAiPhotoConsent();
                        void runPosterExtraction(true);
                      }}
                    >
                      Allow &amp; extract
                    </button>
                    <button
                      type="button"
                      className="btn min-h-10 px-3.5 text-xs"
                      onClick={() => setAskingConsent(false)}
                    >
                      Not now
                    </button>
                  </div>
                </div>
              )}

              {extractError && <FieldError message={extractError} />}

              {review && (
                <div
                  role="region"
                  aria-label="Review extracted event details"
                  className="fade space-y-3 rounded-[20px] border border-accent-text/40 bg-panel-subtle p-4"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[0.75rem] font-extrabold tracking-[0.03em] text-accent-text uppercase">
                      <Icon name="sparkles" className="size-3.5" strokeWidth={2.2} />
                      Review extracted details
                    </span>
                    <button
                      type="button"
                      className="btn btn-quiet min-h-8 px-2 text-xs"
                      onClick={() => setReview(null)}
                    >
                      Dismiss
                    </button>
                  </div>
                  <p className="text-[0.8125rem] text-muted">
                    Edit any value below, then apply the fields you want. Nothing is saved until you
                    submit the form.
                  </p>

                  <div className="space-y-2.5">
                    <ReviewField
                      id={`${id}-review-name`}
                      label="Event name"
                      checked={review.selected.name}
                      value={review.name}
                      placeholder="Not found on poster"
                      unclear={review.unclear.includes("name")}
                      onToggle={(checked) =>
                        setReview((cur) => cur && { ...cur, selected: { ...cur.selected, name: checked } })
                      }
                      onChange={(value) =>
                        setReview((cur) =>
                          cur && {
                            ...cur,
                            name: value,
                            selected: { ...cur.selected, name: Boolean(value.trim()) },
                          },
                        )
                      }
                    />
                    <ReviewField
                      id={`${id}-review-date`}
                      label="Date"
                      type="date"
                      checked={review.selected.date}
                      value={review.date}
                      unclear={review.unclear.includes("date")}
                      unclearNote="Date was unclear on the poster. Pick it manually."
                      onToggle={(checked) =>
                        setReview((cur) => cur && { ...cur, selected: { ...cur.selected, date: checked } })
                      }
                      onChange={(value) =>
                        setReview((cur) =>
                          cur && {
                            ...cur,
                            date: value,
                            selected: { ...cur.selected, date: Boolean(value) },
                          },
                        )
                      }
                    />
                    <ReviewField
                      id={`${id}-review-location`}
                      label="Venue / location"
                      checked={review.selected.location}
                      value={review.location}
                      placeholder="Not found on poster"
                      unclear={review.unclear.includes("location")}
                      onToggle={(checked) =>
                        setReview((cur) =>
                          cur && { ...cur, selected: { ...cur.selected, location: checked } },
                        )
                      }
                      onChange={(value) =>
                        setReview((cur) =>
                          cur && {
                            ...cur,
                            location: value,
                            selected: { ...cur.selected, location: Boolean(value.trim()) },
                          },
                        )
                      }
                    />
                  </div>

                  <button
                    type="button"
                    className="btn btn-primary min-h-10 w-full text-xs"
                    disabled={
                      !(
                        (review.selected.name && review.name.trim()) ||
                        (review.selected.date && /^\d{4}-\d{2}-\d{2}$/.test(review.date)) ||
                        (review.selected.location && review.location.trim())
                      )
                    }
                    onClick={applyReview}
                  >
                    <Icon name="check" className="size-4" strokeWidth={2.4} />
                    Apply selected fields
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        <div>
          <label htmlFor={`${id}-name`} className="label">
            Name
          </label>
          <input
            id={`${id}-name`}
            className="field mt-1.5"
            autoComplete="off"
            autoFocus={!event}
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

function ReviewField({
  id,
  label,
  type = "text",
  checked,
  value,
  placeholder,
  unclear,
  unclearNote,
  onToggle,
  onChange,
}: {
  id: string;
  label: string;
  type?: string;
  checked: boolean;
  value: string;
  placeholder?: string;
  unclear: boolean;
  unclearNote?: string;
  onToggle: (checked: boolean) => void;
  onChange: (value: string) => void;
}) {
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="flex items-center gap-2 text-[0.8125rem] font-bold text-text">
        <input
          type="checkbox"
          className="size-4 shrink-0 accent-accent"
          checked={checked}
          onChange={(event) => onToggle(event.target.checked)}
        />
        <span>{label}</span>
      </label>
      <input
        id={id}
        type={type}
        className="field min-h-10 py-1.5 text-sm"
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
      {unclear && (
        <p className="text-[0.75rem] font-semibold text-warning">
          {unclearNote ?? "Unclear on the poster. Please verify."}
        </p>
      )}
    </div>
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
    aiSummary: latest.aiSummary ?? null,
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
