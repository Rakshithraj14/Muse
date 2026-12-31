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
  /** Animates populated OCR fields into place and tags them until edited. */
  revealScanned?: boolean;
  /** May throw when the browser refuses to store the lead. */
  onSave: (fields: LeadFields) => void;
  onCancel: () => void;
}

export function LeadForm({
  initial,
  submitLabel,
  cancelLabel,
  revealScanned = false,
  onSave,
  onCancel,
}: LeadFormProps) {
  const [draft, setDraft] = useState(initial);
  const [scanned, setScanned] = useState<Set<keyof ContactFields>>(() => {
    const found = new Set<keyof ContactFields>();
    if (revealScanned) {
      for (const { key } of FIELDS) {
        if (initial[key].trim()) found.add(key);
      }
    }
    return found;
  });
  const [error, setError] = useState("");

  function update(key: keyof LeadFields, value: string) {
    setDraft((current) => ({ ...current, [key]: value }));
    if (key !== "notes" && scanned.has(key)) {
      setScanned((current) => {
        const next = new Set(current);
        next.delete(key);
        return next;
      });
    }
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
                onChange={(event) => update(key, event.target.value)}
              />
            </label>
          );
        })}
      </div>

      <label
        className={`label ${revealScanned ? "field-materialize" : ""}`}
        style={revealScanned ? { animationDelay: `${FIELDS.length * 65}ms` } : undefined}
      >
        Notes
        <textarea
          className="field mt-1.5 resize-none"
          rows={3}
          placeholder="Met at booth 14, send pricing..."
          value={draft.notes}
          onChange={(event) => update("notes", event.target.value)}
        />
      </label>

      {error && (
        <p
          role="alert"
          className="flex items-start gap-2 rounded-[18px] border border-danger/35 bg-danger/10 px-4 py-3 text-sm font-semibold text-danger"
        >
          <Icon name="alertCircle" className="mt-0.5 size-4 shrink-0" />
          {error}
        </p>
      )}

      <div className="flex gap-3 pt-2">
        <button type="submit" className="btn btn-primary flex-1">
          <Icon name="check" className="size-4.5" strokeWidth={2.4} />
          {submitLabel}
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          {cancelLabel}
        </button>
      </div>
    </form>
  );
}
