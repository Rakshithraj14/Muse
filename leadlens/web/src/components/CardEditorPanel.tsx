import type { Card, HideableField, Plan } from "@leadlens/shared";
import { cardSchema } from "@leadlens/shared/schemas";
import { useEffect, useState, type FormEvent } from "react";
import { cardUrl } from "../core/card-link";
import { isCardPlanBlocked } from "../core/live-plan";
import { cardShareMessage } from "../core/social";
import { ApiError } from "../core/sync/api-client";
import { sync, useSyncStatus } from "../sync";
import { Icon } from "./Icon";
import { ShareBar } from "./ShareBar";

const EMPTY_CARD: Card = {
  slug: "",
  visibility: "public",
  hiddenFields: [],
  leadForm: true,
  name: "",
  title: "",
  company: "",
  phone: "",
  email: "",
  website: "",
  location: "",
  bio: "",
};

const HIDEABLE_OPTIONS: ReadonlyArray<{ key: HideableField; label: string }> = [
  { key: "title", label: "Job title" },
  { key: "company", label: "Company" },
  { key: "phone", label: "Phone" },
  { key: "email", label: "Email" },
  { key: "website", label: "Website" },
  { key: "location", label: "Location" },
  { key: "bio", label: "Bio" },
];

/** Owner editor for the public e-visiting card (/c/<slug>). */
export function CardEditorPanel() {
  const status = useSyncStatus();
  const user = status?.user ?? null;
  const [card, setCard] = useState<Card>(EMPTY_CARD);
  const [savedSlug, setSavedSlug] = useState<string | null>(null);
  const [activePlan, setActivePlan] = useState<Plan | null>(null);
  const [phase, setPhase] = useState<"loading" | "ready" | "saving" | "error">("loading");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!user || !sync) {
      setActivePlan(null);
      return;
    }
    const token = sync.getToken();
    if (!token) {
      setActivePlan(null);
      setError("Your session expired. Sign in again on the General tab.");
      setPhase("error");
      return;
    }
    let active = true;
    setPhase("loading");
    setError("");
    setActivePlan(null);
    Promise.all([
      sync.getApi().getMyCard(token),
      sync.getApi().getSubscription(token).catch(() => null),
    ])
      .then(([loaded, subscription]) => {
        if (!active) return;
        if (loaded) {
          setCard(loaded);
          setSavedSlug(loaded.slug);
        } else {
          setCard({ ...EMPTY_CARD, name: user.name, email: user.email });
          setSavedSlug(null);
        }
        setActivePlan(subscription?.plan ?? null);
        setPhase("ready");
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(err instanceof ApiError ? err.message : "Could not load your visiting card.");
        setPhase("error");
      });
    return () => {
      active = false;
    };
  }, [user?.id, attempt]);

  if (!user) {
    return (
      <section className="panel space-y-3">
        <div className="flex items-center gap-3">
          <span className="avatar-tile size-11">
            <Icon name="idCard" className="size-5" strokeWidth={2} />
          </span>
          <div>
            <h2>Your visiting card</h2>
            <p className="text-[0.875rem] text-muted">Shareable link, QR code and visitor form</p>
          </div>
        </div>
        <p className="text-[0.9375rem] leading-relaxed text-body">
          {sync
            ? "Sign in on the General tab to create your public card at "
            : "Accounts are turned off on this build. When enabled, you can create your public card at "}
          <code className="font-bold text-text">/c/your-name</code>.
          {" "}Visitors can save your contact file or leave their details straight into your leads.
        </p>
        <a href="#/plans" className="btn btn-primary min-h-11 px-4 text-sm">
          See paid plans
        </a>
      </section>
    );
  }

  const isFree = isCardPlanBlocked(activePlan);
  const shareUrl = savedSlug ? cardUrl(window.location.origin, savedSlug) : "";

  function toggleHidden(field: HideableField) {
    setCard((current) => ({
      ...current,
      hiddenFields: current.hiddenFields.includes(field)
        ? current.hiddenFields.filter((f) => f !== field)
        : [...current.hiddenFields, field],
    }));
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setNotice("");
    setError("");
    const parsed = cardSchema.safeParse(card);
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? "");
        if (key && !next[key]) next[key] = issue.message;
      }
      setFieldErrors(next);
      return;
    }
    const token = sync?.getToken();
    if (!token || !sync) return;
    setFieldErrors({});
    setPhase("saving");
    try {
      const saved = await sync.getApi().saveMyCard(token, parsed.data);
      setCard(saved);
      setSavedSlug(saved.slug);
      setNotice("Visiting card saved and live.");
      setPhase("ready");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not save your card. Try again.");
      setPhase("ready");
    }
  }

  function updateField<K extends keyof Card>(key: K, value: Card[K]) {
    setCard((c) => ({ ...c, [key]: value }));
    setFieldErrors((e) => (e[key] ? { ...e, [key]: "" } : e));
  }

  async function remove() {
    const token = sync?.getToken();
    if (!token || !sync) {
      setError("Your session expired. Sign in again on the General tab.");
      setConfirmDelete(false);
      return;
    }
    setError("");
    setNotice("");
    setPhase("saving");
    try {
      await sync.getApi().deleteMyCard(token);
      setSavedSlug(null);
      setCard({ ...EMPTY_CARD, name: user!.name, email: user!.email });
      setConfirmDelete(false);
      setNotice("Visiting card removed.");
      setPhase("ready");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not delete your card.");
      setConfirmDelete(false);
      setPhase("ready");
    }
  }

  return (
    <div
      className="space-y-5"
      onKeyDown={(event) => {
        if (event.key === "Escape" && confirmDelete) setConfirmDelete(false);
      }}
    >
      {/* Live preview header */}
      <div className="visiting-card-face space-y-4 p-5 sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 wrap-anywhere">
            <p className="text-[0.6875rem] font-bold tracking-[0.06em] text-[#c8f135] uppercase">
              {savedSlug ? card.visibility : "Draft preview"}
              {card.hiddenFields.length > 0 ? ` · ${card.hiddenFields.length} hidden` : ""}
            </p>
            <h2 className="mt-1 text-[1.625rem] leading-tight text-[#f5f7f0]">
              {card.name || "Your name"}
            </h2>
            {((!card.hiddenFields.includes("title") && card.title) ||
              (!card.hiddenFields.includes("company") && card.company)) && (
              <p className="mt-1 text-[0.9375rem] text-[#c9cec1]">
                {!card.hiddenFields.includes("title") ? card.title : ""}
                {!card.hiddenFields.includes("title") &&
                card.title &&
                !card.hiddenFields.includes("company") &&
                card.company
                  ? " at "
                  : ""}
                {!card.hiddenFields.includes("company") && card.company && (
                  <span className="font-bold text-[#f5f7f0]">{card.company}</span>
                )}
              </p>
            )}
            {!card.hiddenFields.includes("location") && card.location && (
              <p className="mt-1 text-[0.8125rem] text-[#9ea693]">{card.location}</p>
            )}
          </div>
          <span className="flex size-10 shrink-0 items-center justify-center rounded-2xl border border-[#3b4231] bg-[#1b1e17] text-[#c8f135]">
            <Icon name="qrCode" className="size-5" strokeWidth={2} />
          </span>
        </div>

        {shareUrl && (
          <div className="space-y-3 border-t border-[#2a2f24] pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="truncate font-mono text-[0.8125rem] font-semibold text-[#c9cec1]">
                /c/{savedSlug}
              </span>
              <a
                href={shareUrl}
                target="_blank"
                rel="noreferrer"
                className="card-button min-h-11 px-3.5 text-xs"
              >
                <Icon name="externalLink" className="size-3.5" strokeWidth={2} />
                Open card
              </a>
            </div>
            <ShareBar
              title={[card.name, card.company].filter(Boolean).join(", ") || "Visiting card"}
              message={cardShareMessage({ isOwner: true })}
              url={shareUrl}
              compact
              onDarkCard
              ariaLabel="Share your visiting card"
            />
          </div>
        )}
      </div>

      {isFree && (
        <div className="panel flex flex-wrap items-center justify-between gap-3 border-warning/35 bg-warning/8">
          <p className="min-w-0 flex-1 text-[0.875rem] font-semibold text-text">
            Creating and editing a visiting card requires Pro or Team.
          </p>
          <a href="#/plans" className="btn btn-primary min-h-11 px-4 text-xs">
            Upgrade
          </a>
        </div>
      )}

      {phase === "error" && (
        <div role="alert" className="panel space-y-3 border-danger/35 bg-danger/8">
          <p className="text-[0.9375rem] font-semibold text-danger">{error}</p>
          <button type="button" className="btn min-h-11 px-4 text-sm" onClick={() => setAttempt(attempt + 1)}>
            Try again
          </button>
        </div>
      )}

      <form onSubmit={save} noValidate className="panel space-y-4">
        <h2>Card details</h2>

        <div>
          <label className="label">
            Link slug
            <input
              className={`field ${fieldErrors.slug ? "border-danger" : ""}`}
              value={card.slug}
              aria-invalid={Boolean(fieldErrors.slug)}
              placeholder="asha-rao"
              onChange={(event) => {
                setCard((c) => ({ ...c, slug: event.target.value.toLowerCase() }));
                setFieldErrors((e) => ({ ...e, slug: "" }));
              }}
            />
          </label>
          {fieldErrors.slug ? (
            <p className="mt-1.5 text-[0.8125rem] font-semibold text-danger">{fieldErrors.slug}</p>
          ) : (
            <p className="mt-1 text-[0.8125rem] text-muted">
              Lowercase letters, digits and hyphens. Lives at /c/{card.slug || "your-name"}.
            </p>
          )}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <TextInput
            label="Full name"
            value={card.name}
            error={fieldErrors.name}
            placeholder="Asha Rao"
            onChange={(name) => updateField("name", name)}
          />
          <TextInput
            label="Job title"
            value={card.title}
            error={fieldErrors.title}
            placeholder="Founder"
            onChange={(title) => updateField("title", title)}
          />
          <TextInput
            label="Company"
            value={card.company}
            error={fieldErrors.company}
            placeholder="Rao Textiles"
            onChange={(company) => updateField("company", company)}
          />
          <TextInput
            label="Phone"
            type="tel"
            value={card.phone}
            error={fieldErrors.phone}
            placeholder="+91 98450 12345"
            onChange={(phone) => updateField("phone", phone)}
          />
          <TextInput
            label="Email"
            type="email"
            value={card.email}
            error={fieldErrors.email}
            placeholder="asha@company.com"
            onChange={(email) => updateField("email", email)}
          />
          <TextInput
            label="Website"
            value={card.website}
            error={fieldErrors.website}
            placeholder="www.company.com"
            onChange={(website) => updateField("website", website)}
          />
          <TextInput
            label="Location"
            value={card.location}
            error={fieldErrors.location}
            placeholder="Bengaluru"
            onChange={(location) => updateField("location", location)}
          />
          <div>
            <label className="label">
              Visibility
              <span className="relative mt-1.5 block">
                <select
                  className="field field-select"
                  value={card.visibility}
                  onChange={(event) =>
                    setCard((c) => ({ ...c, visibility: event.target.value as Card["visibility"] }))
                  }
                >
                  <option value="public">Public (indexed)</option>
                  <option value="unlisted">Unlisted (link only)</option>
                  <option value="private">Private (hidden)</option>
                </select>
                <Icon
                  name="chevronDown"
                  className="pointer-events-none absolute top-1/2 right-4 size-4 -translate-y-1/2 text-muted"
                  strokeWidth={2.2}
                />
              </span>
            </label>
          </div>
        </div>

        <div>
          <label className="label">
            <span className="flex items-center justify-between gap-2">
              <span>Short bio</span>
              <span className="text-[0.75rem] font-medium text-muted tabular-nums">
                {card.bio.length}/400
              </span>
            </span>
            <textarea
              className="field min-h-20 resize-y"
              maxLength={400}
              value={card.bio}
              placeholder="A line about what you do or who you want to meet."
              onChange={(event) => updateField("bio", event.target.value)}
            />
          </label>
        </div>

        <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-[18px] border border-hairline bg-panel-subtle px-4 py-2.5">
          <input
            type="checkbox"
            className="size-4.5 accent-accent"
            checked={card.leadForm}
            onChange={(event) => setCard((c) => ({ ...c, leadForm: event.target.checked }))}
          />
          <span className="text-[0.875rem] font-semibold text-text">
            Let visitors send me their details
          </span>
        </label>

        <div className="space-y-2">
          <p className="label">Hide on public page</p>
          <div className="flex flex-wrap gap-2">
            {HIDEABLE_OPTIONS.map(({ key, label }) => {
              const hidden = card.hiddenFields.includes(key);
              return (
                <button
                  key={key}
                  type="button"
                  aria-pressed={hidden}
                  onClick={() => toggleHidden(key)}
                  className="chip cursor-pointer border-hairline bg-panel-subtle text-muted transition-colors hover:border-border aria-pressed:border-warning/45 aria-pressed:bg-warning/12 aria-pressed:text-warning"
                >
                  {hidden ? `Hidden: ${label}` : label}
                </button>
              );
            })}
          </div>
        </div>

        {notice && (
          <p role="status" className="text-[0.875rem] font-semibold text-success">
            {notice}
          </p>
        )}
        {error && phase !== "error" && (
          <p role="alert" className="text-[0.875rem] font-semibold text-danger">
            {error}
          </p>
        )}

        <div className="flex flex-wrap gap-2.5 pt-1">
          <button
            type="submit"
            className="btn btn-primary flex-1"
            disabled={isFree || phase === "saving" || phase === "loading"}
          >
            <Icon name="check" className="size-4.5" strokeWidth={2.2} />
            {phase === "saving" ? "Saving" : "Save card"}
          </button>
          {savedSlug && !confirmDelete && (
            <button type="button" className="btn btn-danger" onClick={() => setConfirmDelete(true)}>
              <Icon name="trash" className="size-4.5" strokeWidth={2} />
              Delete
            </button>
          )}
        </div>

        {confirmDelete && (
          <div className="fade flex flex-wrap items-center justify-between gap-2 rounded-[18px] border border-danger/35 bg-danger/10 px-4 py-3 text-sm">
            <p className="font-bold text-text">Delete your public card?</p>
            <div className="flex gap-2">
              <button type="button" className="btn min-h-11 px-4 text-xs" onClick={() => setConfirmDelete(false)}>
                Cancel
              </button>
              <button type="button" className="btn btn-danger-solid min-h-11 px-4 text-xs" onClick={remove}>
                Delete card
              </button>
            </div>
          </div>
        )}
      </form>
    </div>
  );
}

function TextInput({
  label,
  value,
  error,
  placeholder,
  type = "text",
  onChange,
}: {
  label: string;
  value: string;
  error?: string;
  placeholder: string;
  type?: string;
  onChange: (value: string) => void;
}) {
  return (
    <div>
      <label className="label">
        {label}
        <input
          className={`field ${error ? "border-danger" : ""}`}
          type={type}
          value={value}
          aria-invalid={Boolean(error)}
          placeholder={placeholder}
          onChange={(event) => onChange(event.target.value)}
        />
      </label>
      {error && <p className="mt-1.5 text-[0.8125rem] font-semibold text-danger">{error}</p>}
    </div>
  );
}
