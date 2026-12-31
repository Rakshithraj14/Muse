import type { ContactFields } from "@leadlens/shared";
import { useState, type FormEvent } from "react";
import type { NewLead } from "../core/lead-store";
import { parseCardText } from "../core/ocr-parse";
import { leadStore } from "../leads";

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
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");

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

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Scan</h1>
      <p className="text-muted">
        Camera scanning is not available yet. Paste the text from a card and LeadLens will sort it
        into contact fields.
      </p>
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
          className="btn btn-primary flex-1"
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
