import type { ContactFields } from "@leadlens/shared";
import { useState } from "react";
import { Brackets } from "../components/Brackets";
import { CameraCapture } from "../components/CameraCapture";
import { Icon } from "../components/Icon";
import { LeadForm } from "../components/LeadForm";
import { PhotoCrop } from "../components/PhotoCrop";
import { PhotoPicker } from "../components/PhotoPicker";
import { PhotoReview } from "../components/PhotoReview";
import { EMPTY_FIELDS, hasContactField, type LeadFields } from "../core/lead-fields";
import { parseCardText } from "../core/ocr-parse";
import { leadStore } from "../leads";
import { createThumbnail, type Photo } from "../photo";

export function ScanView() {
  const [pasting, setPasting] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [uncropped, setUncropped] = useState<Photo | null>(null);
  const [draft, setDraft] = useState<LeadFields | null>(null);
  const [cardText, setCardText] = useState("");
  const [pickerError, setPickerError] = useState("");
  const [status, setStatus] = useState("");
  const [hint, setHint] = useState("");

  function openCamera() {
    setStatus("");
    setPickerError("");
    setPhoto(null);
    setCameraOpen(true);
  }

  function showPhoto(next: Photo) {
    setStatus("");
    setPickerError("");
    setCameraOpen(false);
    setUncropped(null);
    setPhoto(next);
  }

  function startCrop(next: Photo) {
    setStatus("");
    setPickerError("");
    setCameraOpen(false);
    setUncropped(next);
  }

  function enterByHand() {
    setStatus("");
    setPickerError("");
    setHint("");
    setDraft(EMPTY_FIELDS);
  }

  function reviewFields(fields: ContactFields) {
    const next = { ...fields, notes: "" };
    setStatus("");
    setHint(
      hasContactField(next)
        ? "Compare these details with your photo and fix anything that was misread."
        : "No contact details were found. Fill them in below, or go back and try a clearer photo.",
    );
    setDraft(next);
  }

  function save(fields: LeadFields) {
    const thumbnail = photo ? createThumbnail(photo) : undefined;
    const lead = leadStore.add({ ...fields, thumbnail });
    setDraft(null);
    setPhoto(null);
    setCardText("");
    setPasting(false);
    setStatus(
      photo && !lead.thumbnail
        ? "Lead saved on this device, without its photo because photo storage is full."
        : "Lead saved on this device.",
    );
  }

  if (draft) {
    return (
      <div key="draft" className="fade space-y-5">
        <div>
          <h1>Check the details</h1>
          {hint && <p className="mt-1 text-[0.9375rem]">{hint}</p>}
        </div>
        {photo && (
          <img
            src={photo.previewUrl}
            alt="The scanned photo"
            className="photo max-h-56"
          />
        )}
        <LeadForm
          initial={draft}
          submitLabel="Save lead"
          cancelLabel="Back"
          onSave={save}
          onCancel={() => setDraft(null)}
        />
      </div>
    );
  }

  if (cameraOpen) {
    return (
      <CameraCapture
        onCapture={showPhoto}
        onPick={startCrop}
        onCancel={() => setCameraOpen(false)}
      />
    );
  }

  if (uncropped) {
    return (
      <PhotoCrop
        photo={uncropped}
        onDone={showPhoto}
        onCancel={() => setUncropped(null)}
      />
    );
  }

  if (photo) {
    return (
      <PhotoReview
        photo={photo}
        onRead={reviewFields}
        onEnterByHand={enterByHand}
        onRetake={openCamera}
        onPick={startCrop}
        onCancel={() => setPhoto(null)}
      />
    );
  }

  return (
    <div key="start" className="fade space-y-6">
      <div>
        <h1>Scan</h1>
        <p className="mt-1 text-[0.9375rem]">
          Cards and badges are read on this device and never uploaded.
        </p>
      </div>

      {status && (
        <div
          role="status"
          className="fade flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-success/35 bg-success/10 px-4 py-3 text-text"
        >
          <span className="flex items-center gap-2.5 text-[0.9375rem] font-medium">
            <Icon name="checkCircle" className="size-5 shrink-0 text-success" />
            {status}
          </span>
          <div className="flex items-center gap-1">
            <a
              href="#/leads"
              className="inline-flex min-h-9 items-center gap-1 rounded-lg px-2.5 text-sm font-bold text-success hover:bg-success/15"
            >
              View leads
              <Icon name="arrowRight" className="size-4" />
            </a>
            <button
              type="button"
              className="icon-btn size-9"
              aria-label="Dismiss message"
              onClick={() => setStatus("")}
            >
              <Icon name="x" className="size-4" />
            </button>
          </div>
        </div>
      )}

      <AdaptiveViewfinder />

      <div className="space-y-2.5">
        <div className="grid grid-cols-1 gap-3 min-[340px]:grid-cols-2">
          <button type="button" className="btn btn-primary w-full" onClick={openCamera}>
            <Icon name="camera" />
            Open camera
          </button>
          <PhotoPicker
            label="Choose photo"
            className="w-full"
            onPick={startCrop}
            onError={setPickerError}
          />
        </div>
        {pickerError && (
          <p
            role="alert"
            className="flex items-center gap-2 rounded-xl border border-danger/30 bg-danger/8 px-3.5 py-2.5 text-sm text-danger"
          >
            <Icon name="alertCircle" className="size-4 shrink-0" />
            {pickerError}
          </p>
        )}
      </div>

      <div className="space-y-4 border-t border-hairline pt-4">
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            className="btn btn-quiet gap-1.5 text-[0.875rem]"
            aria-expanded={pasting}
            onClick={() => setPasting(!pasting)}
          >
            <Icon name="clipboard" className="size-4" />
            Paste text
          </button>
          <span aria-hidden="true" className="h-4 w-px bg-hairline" />
          <button
            type="button"
            className="btn btn-quiet gap-1.5 text-[0.875rem]"
            onClick={enterByHand}
          >
            <Icon name="pencil" className="size-4" />
            Enter by hand
          </button>
        </div>

        {pasting && (
          <div className="fade panel space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="paste-text-input" className="label">
                Paste contact text
              </label>
              <button
                type="button"
                className="icon-btn size-8"
                aria-label="Close paste text"
                onClick={() => setPasting(false)}
              >
                <Icon name="x" className="size-4" />
              </button>
            </div>
            <textarea
              id="paste-text-input"
              className="field leading-relaxed"
              rows={5}
              autoFocus
              placeholder={"Meera Nair\nNorthline Textiles\n+91 98450 12345\nmeera@northline.example"}
              value={cardText}
              onChange={(event) => setCardText(event.target.value)}
            />
            <button
              type="button"
              className="btn btn-primary w-full"
              disabled={!cardText.trim()}
              onClick={() => reviewFields(parseCardText(cardText))}
            >
              Read text
            </button>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-[0.8125rem] text-muted">
        <span className="inline-flex items-center gap-1.5">
          <Icon name="lock" className="size-3.5 text-accent-text" />
          Private on-device OCR
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Icon name="wifi" className="size-3.5 text-accent-text" />
          Offline after first scan
        </span>
      </div>
    </div>
  );
}

/** Single universal viewfinder accepting both landscape cards and upright badges. */
function AdaptiveViewfinder() {
  return (
    <div className="viewfinder flex aspect-[16/10] items-center justify-center">
      <Brackets className="inset-4 sm:inset-5" />
      <div aria-hidden="true" className="scan-sweep" />
      {/* Subtle upright badge outline overlapping the landscape card outline */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute aspect-[0.72] h-[78%] rounded-xl border border-dashed border-cyan/38"
      />
      <div className="relative flex aspect-[1.6] w-[72%] max-w-[21rem] flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-cyan/60 bg-[#0a1220]/55 px-4 py-3 text-center backdrop-blur-[1px]">
        <span className="flex size-10 items-center justify-center rounded-full border border-cyan/30 bg-cyan/10 text-cyan">
          <Icon name="aperture" className="size-5" />
        </span>
        <div className="space-y-0.5">
          <p className="text-sm font-bold text-[#f2f6fc]">Frame a card or badge</p>
          <p className="text-xs text-[#9fb3ce]">Auto-crops landscape or portrait</p>
        </div>
      </div>
    </div>
  );
}
