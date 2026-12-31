import { useId, useRef, useState, type FormEvent } from "react";
import { EMPTY_DRAFT, newSubmission, type CardDraft, type CardErrors } from "../core/card-form";
import { ApiError, type ApiClient } from "../core/sync/api-client";
import { Icon } from "./Icon";

const FIELDS: ReadonlyArray<{ key: keyof CardDraft; label: string; type: string; autoComplete: string }> = [
  { key: "name", label: "Your name", type: "text", autoComplete: "name" },
  { key: "phone", label: "Phone", type: "tel", autoComplete: "tel" },
  { key: "email", label: "Email", type: "email", autoComplete: "email" },
  { key: "company", label: "Company (optional)", type: "text", autoComplete: "organization" },
];

interface CardLeadFormProps {
  api: ApiClient;
  slug: string;
  /** How the card's owner is called in a sentence. */
  owner: string;
}

/** Lets a visitor leave their own details, which become a lead of the card's owner. */
export function CardLeadForm({ api, slug, owner }: CardLeadFormProps) {
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const [errors, setErrors] = useState<CardErrors>({});
  const [phase, setPhase] = useState<"editing" | "sending" | "sent">("editing");
  const [failure, setFailure] = useState("");
  const [submission, setSubmission] = useState(newSubmission);
  const form = useRef<HTMLFormElement>(null);
  const id = useId();

  function change(key: keyof CardDraft, value: string) {
    setDraft((current) => ({ ...current, [key]: value }));
    setErrors((current) => {
      const next = { ...current, [key]: undefined };
      // Either of the two is enough.
      if (key === "email" && !draft.phone.trim()) next.phone = undefined;
      return next;
    });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (phase === "sending") return;
    const { details, errors: found } = submission.prepare(draft);
    setErrors(found);
    setFailure("");
    if (!details) {
      const first = [...FIELDS.map(({ key }) => key), "note" as const].find((key) => found[key]);
      form.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
      return;
    }
    setPhase("sending");
    try {
      await api.leaveDetails(slug, details);
      setPhase("sent");
    } catch (error) {
      setFailure(explain(error, owner));
      setPhase("editing");
    }
  }

  if (phase === "sent") {
    return (
      <section className="panel fade space-y-4" role="status">
        <span className="flex size-12 items-center justify-center rounded-full bg-accent text-on-accent">
          <Icon name="check" className="size-6" strokeWidth={2.6} />
        </span>
        <div className="space-y-1.5 wrap-anywhere">
          <h2 className="text-[1.375rem]">{owner} has your details</h2>
          <p className="text-[0.9375rem] leading-relaxed">
            Sent: {[draft.name, draft.phone, draft.email, draft.company].map((text) => text.trim()).filter(Boolean).join(", ")}
          </p>
        </div>
        <button
          type="button"
          className="btn"
          onClick={() => {
            setSubmission(newSubmission());
            setDraft(EMPTY_DRAFT);
            setPhase("editing");
          }}
        >
          Send for someone else
        </button>
      </section>
    );
  }

  const describe = (key: keyof CardDraft) =>
    ({
      name: key,
      value: draft[key],
      "aria-invalid": Boolean(errors[key]),
      "aria-describedby": errors[key] ? `${id}-${key}` : undefined,
    }) as const;
  const message = (key: keyof CardDraft) =>
    errors[key] && (
      <p id={`${id}-${key}`} className="mt-1.5 text-[0.8125rem] font-semibold text-danger">
        {errors[key]}
      </p>
    );

  return (
    <form ref={form} onSubmit={submit} noValidate className="panel space-y-5" aria-labelledby={`${id}-title`}>
      <div className="space-y-1.5 wrap-anywhere">
        <h2 id={`${id}-title`} className="text-[1.375rem]">
          Send {owner} your details
        </h2>
        <p className="text-[0.9375rem] leading-relaxed">A phone number or an email is enough.</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {FIELDS.map(({ key, label, type, autoComplete }) => (
          <div key={key} className={key === "name" || key === "company" ? "sm:col-span-2" : ""}>
            <label className="label">
              {label}
              <input
                className={`field ${errors[key] ? "border-danger" : ""}`}
                type={type}
                autoComplete={autoComplete}
                onChange={(event) => change(key, event.target.value)}
                {...describe(key)}
              />
            </label>
            {message(key)}
          </div>
        ))}
        <div className="sm:col-span-2">
          <label className="label">
            Note (optional)
            <textarea
              className={`field min-h-24 resize-y ${errors.note ? "border-danger" : ""}`}
              onChange={(event) => change("note", event.target.value)}
              {...describe("note")}
            />
          </label>
          {message("note")}
        </div>
      </div>
      {failure && (
        <p
          role="alert"
          className="flex items-start gap-2 rounded-[18px] border border-danger/35 bg-danger/10 px-4 py-3 text-sm font-semibold text-danger"
        >
          <Icon name="alertCircle" className="mt-0.5 size-4" />
          {failure}
        </p>
      )}
      <button
        type="submit"
        aria-disabled={phase === "sending"}
        className="btn w-full border-text bg-text text-bg hover:border-text hover:bg-text hover:opacity-90"
      >
        <Icon
          name={phase === "sending" ? "rotateCw" : "arrowRight"}
          className={`size-4.5 ${phase === "sending" ? "animate-spin" : ""}`}
          strokeWidth={2.2}
        />
        {phase === "sending" ? "Sending" : "Send my details"}
      </button>
      <p className="text-[0.8125rem] leading-relaxed text-muted">
        Only {owner} gets them, as a contact in LeadLens.
      </p>
    </form>
  );
}

function explain(error: unknown, owner: string): string {
  if (!(error instanceof ApiError)) return "Not sent. Check your connection and try again. Your entries are still here.";
  if (error.status === 429) return "Many people are sending their details right now. Try again in a few minutes.";
  if (error.status === 403 || error.status === 404) return `${owner} does not take details here any more.`;
  return "Not sent, because the server has a problem. Try again in a moment. Your entries are still here.";
}
