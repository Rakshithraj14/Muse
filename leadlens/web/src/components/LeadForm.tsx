import type { ContactFields } from "@leadlens/shared";
import { useState, type FormEvent } from "react";
import { hasContactField, type LeadFields } from "../core/lead-fields";

const FIELDS: ReadonlyArray<{ key: keyof ContactFields; label: string; type: string }> = [
  { key: "name", label: "Name", type: "text" },
  { key: "phone", label: "Phone", type: "tel" },
  { key: "email", label: "Email", type: "email" },
  { key: "company", label: "Company", type: "text" },
  // Cards print addresses without "https://", which type="url" would reject.
  { key: "website", label: "Website", type: "text" },
];

interface LeadFormProps {
  initial: LeadFields;
  submitLabel: string;
  cancelLabel: string;
  /** May throw when the browser refuses to store the lead. */
  onSave: (fields: LeadFields) => void;
  onCancel: () => void;
}

export function LeadForm({ initial, submitLabel, cancelLabel, onSave, onCancel }: LeadFormProps) {
  const [draft, setDraft] = useState(initial);
  const [error, setError] = useState("");

  function save(event: FormEvent) {
    event.preventDefault();
    if (!hasContactField(draft)) {
      setError("Fill in at least one contact field before saving.");
      return;
    }
    try {
      onSave(draft);
    } catch {
      setError("This lead could not be saved. Browser storage may be full or blocked.");
    }
  }

  return (
    <form onSubmit={save} noValidate className="space-y-4">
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
          {submitLabel}
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          {cancelLabel}
        </button>
      </div>
    </form>
  );
}
