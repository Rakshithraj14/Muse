import type { ContactFields } from "@leadlens/shared";
import { useState, type FormEvent } from "react";
import { hasContactField, type LeadFields } from "../core/lead-fields";
import { Icon } from "./Icon";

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
  submitLabel: string;
  cancelLabel: string;
  /** May throw when the browser refuses to store the lead. */
  onSave: (fields: LeadFields) => void;
  onCancel: () => void;
}

export function LeadForm({ initial, submitLabel, cancelLabel, onSave, onCancel }: LeadFormProps) {
  const [draft, setDraft] = useState(initial);
  const [error, setError] = useState("");

  function update(key: keyof LeadFields, value: string) {
    setDraft((current) => ({ ...current, [key]: value }));
    if (error) setError("");
  }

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
    <form onSubmit={save} noValidate className="panel space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        {FIELDS.map(({ key, label, type, placeholder }, index) => (
          <label
            key={key}
            className={`label ${index === 0 || index === FIELDS.length - 1 ? "sm:col-span-2" : ""}`}
          >
            {label}
            <input
              className="field"
              type={type}
              autoComplete="off"
              placeholder={placeholder}
              aria-invalid={Boolean(error && !hasContactField(draft))}
              value={draft[key]}
              onChange={(event) => update(key, event.target.value)}
            />
          </label>
        ))}
      </div>
      <label className="label">
        Notes
        <textarea
          className="field"
          rows={3}
          placeholder="Met at booth 14, send pricing..."
          value={draft.notes}
          onChange={(event) => update("notes", event.target.value)}
        />
      </label>
      {error && (
        <p
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-danger/30 bg-danger/8 px-3.5 py-2.5 text-sm font-medium text-danger"
        >
          <Icon name="alertCircle" className="mt-0.5 size-4 shrink-0" />
          {error}
        </p>
      )}
      <div className="flex gap-3 pt-2">
        <button type="submit" className="btn btn-primary flex-1">
          <Icon name="check" className="size-4.5" />
          {submitLabel}
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          {cancelLabel}
        </button>
      </div>
    </form>
  );
}
