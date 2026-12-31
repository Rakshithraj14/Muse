import type { ContactFields } from "@leadlens/shared";
import { useState, type FormEvent } from "react";
import { CameraCapture } from "../components/CameraCapture";
import { PhotoPicker } from "../components/PhotoPicker";
import type { NewLead } from "../core/lead-store";
import { parseCardText } from "../core/ocr-parse";
import { leadStore } from "../leads";
import type { Photo } from "../photo";

const FIELDS: ReadonlyArray<{ key: keyof ContactFields; label: string; type: string }> = [
  { key: "name", label: "Name", type: "text" },
  { key: "phone", label: "Phone", type: "tel" },
  { key: "email", label: "Email", type: "email" },
  { key: "company", label: "Company", type: "text" },
  // Cards print addresses without "https://", which type="url" would reject.
  { key: "website", label: "Website", type: "text" },
];

const EMPTY: NewLead = { name: "", phone: "", email: "", company: "", website: "", notes: "" };

export function ScanView() {
  const [cardText, setCardText] = useState("");
  const [draft, setDraft] = useState<NewLead | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");

  function showPhoto(next: Photo) {
    setPhoto(next);
    setCameraOpen(false);
    setStatus("");
  }

  function openCamera() {
    setPhoto(null);
    setCameraOpen(true);
    setStatus("");
  }

  function review(next: NewLead) {
    setDraft(next);
    setStatus("");
    setError("");
  }

  function save(event: FormEvent) {
    event.preventDefault();
    if (!draft) return;
    if (!FIELDS.some(({ key }) => draft[key].trim())) {
      setError("Fill in at least one contact field before saving.");
      return;
    }
    try {
      leadStore.add(draft);
    } catch {
      setError("This lead could not be saved. Browser storage may be full or blocked.");
      return;
    }
    setDraft(null);
    setPhoto(null);
    setCardText("");
    setError("");
    setStatus("Lead saved on this device.");
  }

  if (draft) {
    return (
      <form onSubmit={save} noValidate className="space-y-4">
        <h1 className="text-2xl font-semibold">Check the details</h1>
        {FIELDS.map(({ key, label, type }) => (
          <label key={key} className="block text-sm font-medium">
            {label}
            <input
              className="field"
              type={type}
              autoComplete="off"
              value={draft[key]}
              onChange={(event) => setDraft({ ...draft, [key]: event.target.value })}
            />
          </label>
        ))}
        <label className="block text-sm font-medium">
          Notes
          <textarea
            className="field"
            rows={3}
            value={draft.notes}
            onChange={(event) => setDraft({ ...draft, notes: event.target.value })}
          />
        </label>
        {error && (
          <p role="alert" className="text-danger">
            {error}
          </p>
        )}
        <div className="flex gap-3">
          <button type="submit" className="btn btn-primary flex-1">
            Save lead
          </button>
          <button type="button" className="btn" onClick={() => setDraft(null)}>
            Back
          </button>
        </div>
      </form>
    );
  }

  if (cameraOpen) {
    return <CameraCapture onCapture={showPhoto} onCancel={() => setCameraOpen(false)} />;
  }

  if (photo) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-semibold">Check the photo</h1>
        <img
          src={photo.previewUrl}
          alt="The card you photographed"
          className="max-h-[60dvh] w-full rounded-lg border border-border object-contain"
        />
        <button type="button" className="btn btn-primary w-full" onClick={() => review(EMPTY)}>
          Enter details
        </button>
        <div className="flex flex-wrap gap-3">
          <button type="button" className="btn flex-1" onClick={openCamera}>
            Retake
          </button>
          <PhotoPicker label="Choose another" onPick={showPhoto} />
          <button type="button" className="btn" onClick={() => setPhoto(null)}>
            Cancel
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Scan</h1>
      <p className="text-muted">Photograph a business card or badge, or paste its text below.</p>
      <div className="flex flex-wrap gap-3">
        <button type="button" className="btn btn-primary flex-1" onClick={openCamera}>
          Open camera
        </button>
        <PhotoPicker label="Choose a photo" onPick={showPhoto} />
      </div>
      <label className="block text-sm font-medium">
        Card text
        <textarea
          className="field"
          rows={8}
          value={cardText}
          onChange={(event) => setCardText(event.target.value)}
        />
      </label>
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          className="btn flex-1"
          disabled={!cardText.trim()}
          onClick={() => review({ ...parseCardText(cardText), notes: "" })}
        >
          Read card text
        </button>
        <button type="button" className="btn" onClick={() => review(EMPTY)}>
          Enter by hand
        </button>
      </div>
      <p role="status">{status}</p>
    </div>
  );
}
