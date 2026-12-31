import type { ContactFields } from "@leadlens/shared";
import { useState } from "react";
import { Brackets } from "../components/Brackets";
import { CameraCapture } from "../components/CameraCapture";
import { Icon } from "../components/Icon";
import { LeadForm } from "../components/LeadForm";
import { PhotoCrop } from "../components/PhotoCrop";
import { PhotoPicker } from "../components/PhotoPicker";
import { PhotoReview } from "../components/PhotoReview";
import { Segmented } from "../components/Segmented";
import { BADGE_RATIO, CARD_RATIO } from "../core/crop";
import { EMPTY_FIELDS, hasContactField, type LeadFields } from "../core/lead-fields";
import { parseCardText } from "../core/ocr-parse";
import { leadStore } from "../leads";
import { createThumbnail, type Photo } from "../photo";

type Mode = "card" | "badge" | "photo";

const MODES: ReadonlyArray<{ value: Mode; label: string }> = [
  { value: "card", label: "Card" },
  { value: "badge", label: "Badge" },
  { value: "photo", label: "Photo" },
];

export function ScanView() {
  const [mode, setMode] = useState<Mode>("card");
  const [pasting, setPasting] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [uncropped, setUncropped] = useState<Photo | null>(null);
  const [draft, setDraft] = useState<LeadFields | null>(null);
  const [cardText, setCardText] = useState("");
  const [status, setStatus] = useState("");
  const [hint, setHint] = useState("");

  const subject = mode === "badge" ? "badge" : "card";
  const ratio = mode === "badge" ? BADGE_RATIO : CARD_RATIO;

  function openCamera() {
    setStatus("");
    setPhoto(null);
    setCameraOpen(true);
  }

  function showPhoto(next: Photo) {
    setStatus("");
    setCameraOpen(false);
    setUncropped(null);
    setPhoto(next);
  }

  function startCrop(next: Photo) {
    setStatus("");
    setCameraOpen(false);
    setUncropped(next);
  }

  function enterByHand() {
    setStatus("");
    setHint("");
    setDraft(EMPTY_FIELDS);
  }

  function reviewFields(fields: ContactFields) {
    const next = { ...fields, notes: "" };
    setStatus("");
    setHint(
      hasContactField(next)
        ? "Compare these with the card and correct anything that was misread."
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
        ? "Lead saved on this device, but without its photo because photo storage is full."
        : "Lead saved on this device.",
    );
  }

  if (draft) {
    return (
      <div key="draft" className="fade space-y-5">
        <h1>Check the details</h1>
        {photo && (
          <img
            src={photo.previewUrl}
            alt="The scanned card"
            className="photo max-h-64"
          />
        )}
        {hint && <p>{hint}</p>}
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
        subject={subject}
        ratio={ratio}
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
        subject={subject}
        ratio={ratio}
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
    <div key="start" className="fade space-y-5">
      <div>
        <h1>Scan</h1>
        <p className="mt-1">Photos are read on this device and never uploaded.</p>
      </div>
      {status && (
        <p
          role="status"
          className="flex flex-wrap items-center justify-between gap-x-4 rounded-xl border border-success/40 bg-success/10 px-4 py-2 font-medium text-text"
        >
          {status}
          <a href="#/leads" className="inline-flex min-h-11 items-center font-bold underline">
            See your leads
          </a>
        </p>
      )}
      <Segmented label="What to scan" options={MODES} value={mode} onChange={setMode} />
      <Viewfinder mode={mode} />
      <div className="flex flex-wrap gap-3">
        {mode !== "photo" && (
          <button type="button" className="btn btn-primary flex-1" onClick={openCamera}>
            <Icon name="camera" />
            Open camera
          </button>
        )}
        <PhotoPicker label="Choose a photo" primary={mode === "photo"} onPick={startCrop} />
      </div>
      <div className="flex flex-wrap justify-center gap-x-2 border-t border-hairline pt-3">
        <button
          type="button"
          className="btn btn-quiet"
          aria-expanded={pasting}
          onClick={() => setPasting(!pasting)}
        >
          Paste card text
        </button>
        <button type="button" className="btn btn-quiet" onClick={enterByHand}>
          Enter by hand
        </button>
      </div>
      {pasting && (
        <div className="fade space-y-3">
          <label className="label">
            Card text
            <textarea
              className="field"
              rows={5}
              autoFocus
              value={cardText}
              onChange={(event) => setCardText(event.target.value)}
            />
          </label>
          <button
            type="button"
            className="btn w-full"
            disabled={!cardText.trim()}
            onClick={() => reviewFields(parseCardText(cardText))}
          >
            Read card text
          </button>
        </div>
      )}
    </div>
  );
}

const GUIDES: Record<Mode, { shape: string; hint: string }> = {
  card: { shape: "aspect-[1.6] h-[64%]", hint: "Lay the card flat in good light" },
  badge: { shape: "aspect-[0.7] h-[78%]", hint: "Hold the badge upright" },
  photo: { shape: "aspect-[1.6] h-[64%]", hint: "Use a photo you already have" },
};

/** Shows how to line things up. The live camera view opens on its own screen. */
function Viewfinder({ mode }: { mode: Mode }) {
  const { shape, hint } = GUIDES[mode];
  return (
    <div className="viewfinder flex aspect-[16/10] items-center justify-center">
      <Brackets className="inset-4" />
      <div
        key={mode}
        className={`fade flex flex-col items-center justify-center gap-2.5 rounded-xl border border-dashed border-cyan/60 p-3 text-center text-sm text-[#c7d2e4] ${shape}`}
      >
        <Icon name={mode === "photo" ? "image" : "aperture"} className="size-7 text-cyan" />
        {hint}
      </div>
    </div>
  );
}
