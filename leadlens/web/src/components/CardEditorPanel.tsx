import type { Card, HideableField, Plan, PublicCard } from "@leadlens/shared";
import { toPublicCard } from "@leadlens/shared/public-card";
import { cardSchema } from "@leadlens/shared/schemas";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  accountCacheKey,
  beginAccountRead,
  commitAccountRead,
  getCachedAccount,
  invalidateAccountCache,
  setAccountCache,
} from "../core/account-cache";
import { cardUrl } from "../core/card-link";
import { previewNote } from "../core/card-note";
import { isValidHexColor, safeLogoSrc, safeProfilePhotoSrc } from "../core/card-theme";
import { isCardPlanBlocked } from "../core/live-plan";
import { cardShareMessage } from "../core/social";
import { ApiError } from "../core/sync/api-client";
import { sync, useSyncStatus } from "../sync";
import { BrandColorPicker } from "./BrandColorPicker";
import { CardProfile } from "./CardProfile";
import { Icon } from "./Icon";
import { PillSelect } from "./PillSelect";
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
  { key: "photoUrl", label: "Profile photo" },
  { key: "title", label: "Job title" },
  { key: "company", label: "Company" },
  { key: "phone", label: "Phone" },
  { key: "email", label: "Email" },
  { key: "website", label: "Website" },
  { key: "linkedin", label: "LinkedIn" },
  { key: "calendly", label: "Calendly" },
  { key: "location", label: "Location" },
  { key: "bio", label: "Bio" },
];

const VISIBILITY_OPTIONS = [
  { value: "public", label: "Public (indexed)" },
  { value: "unlisted", label: "Unlisted (link only)" },
  { value: "private", label: "Private (hidden)" },
] as const;

/** What visitors would get, with stand-ins for what every card has to have. */
function previewOf(card: Card, companyBrandColor?: string): PublicCard {
  const effectiveBrand = card.brandColor || companyBrandColor;
  const draft: Card = {
    ...card,
    name: card.name.trim() || "Your name",
    slug: card.slug.trim() || "your-name",
    ...(effectiveBrand ? { brandColor: effectiveBrand } : {}),
  };
  return toPublicCard(draft);
}

/** Owner editor for the public e-visiting card (/c/<slug>). */
export function CardEditorPanel() {
  const status = useSyncStatus();
  const user = status?.user ?? null;
  const token = user && sync ? sync.getToken() : null;
  const cacheKey = accountCacheKey(user?.id, token);
  const [card, setCard] = useState<Card>(() => {
    const cached = getCachedAccount(cacheKey, "card");
    if (cached) return cached;
    if (cached === null && user) return { ...EMPTY_CARD, name: user.name, email: user.email };
    return EMPTY_CARD;
  });
  const [savedSlug, setSavedSlug] = useState<string | null>(
    () => getCachedAccount(cacheKey, "card")?.slug ?? null,
  );
  const [activePlan, setActivePlan] = useState<Plan | null>(
    () => getCachedAccount(cacheKey, "subscription")?.plan ?? null,
  );
  const [phase, setPhase] = useState<"loading" | "ready" | "saving" | "error">(() =>
    getCachedAccount(cacheKey, "card") !== undefined ? "ready" : "loading",
  );
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [logoError, setLogoError] = useState("");
  const [photoError, setPhotoError] = useState("");
  const companyBrandColor = getCachedAccount(cacheKey, "companyProfile")?.brandColor;
  const dirtyRef = useRef(false);
  const prevKeyRef = useRef<string | null>(cacheKey);

  useEffect(() => {
    const keyChanged = prevKeyRef.current !== cacheKey;
    prevKeyRef.current = cacheKey;
    if (keyChanged) dirtyRef.current = false;

    if (!user || !sync) {
      setActivePlan(null);
      return;
    }
    if (!token) {
      setActivePlan(null);
      setError("Your session expired. Sign in again on the General tab.");
      setPhase("error");
      return;
    }
    let active = true;
    const cachedCard = getCachedAccount(cacheKey, "card");
    const cachedSub = getCachedAccount(cacheKey, "subscription");
    if (cachedCard !== undefined) {
      if (keyChanged || !dirtyRef.current) {
        setCard(cachedCard ?? { ...EMPTY_CARD, name: user.name, email: user.email });
      }
      setSavedSlug(cachedCard ? cachedCard.slug : null);
      setPhase("ready");
    } else {
      if (keyChanged) {
        setCard(EMPTY_CARD);
        setSavedSlug(null);
      }
      setPhase("loading");
    }
    setActivePlan(cachedSub?.plan ?? null);
    setError("");

    const api = sync.getApi();
    const cardSeq = beginAccountRead();
    api
      .getMyCard(token)
      .then((loaded) => {
        const committed = commitAccountRead(cacheKey, "card", loaded, cardSeq);
        if (!active || !committed) return;
        if (loaded) {
          setSavedSlug(loaded.slug);
          if (!dirtyRef.current) setCard(loaded);
        } else {
          setSavedSlug(null);
          if (!dirtyRef.current) setCard({ ...EMPTY_CARD, name: user.name, email: user.email });
        }
        setPhase("ready");
      })
      .catch((err: unknown) => {
        if (!active) return;
        if (err instanceof ApiError && err.status === 401) {
          invalidateAccountCache(cacheKey, "card");
          setError(err.message);
          setPhase("error");
          return;
        }
        if (getCachedAccount(cacheKey, "card") === undefined) {
          setError(err instanceof ApiError ? err.message : "Could not load your visiting card.");
          setPhase("error");
        }
      });

    const subSeq = beginAccountRead();
    api
      .getSubscription(token)
      .then((subscription) => {
        const committed = commitAccountRead(cacheKey, "subscription", subscription, subSeq);
        if (!active || !committed) return;
        setActivePlan(subscription.plan);
      })
      .catch((err: unknown) => {
        if (!active) return;
        if (err instanceof ApiError && err.status === 401) {
          invalidateAccountCache(cacheKey, "subscription");
          setActivePlan(null);
          return;
        }
        if (getCachedAccount(cacheKey, "subscription") === undefined) {
          setActivePlan(null);
        }
      });
    return () => {
      active = false;
    };
  }, [user?.id, token, cacheKey, attempt]);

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
    dirtyRef.current = true;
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
    const currentToken = sync?.getToken();
    if (!currentToken || !sync) return;
    const currentKey = accountCacheKey(user?.id, currentToken);
    setFieldErrors({});
    setPhase("saving");
    try {
      const saved = await sync.getApi().saveMyCard(currentToken, parsed.data);
      if (sync.getToken() !== currentToken) return;
      setAccountCache(currentKey, "card", saved);
      dirtyRef.current = false;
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
    dirtyRef.current = true;
    setCard((c) => ({ ...c, [key]: value }));
    setFieldErrors((e) => (e[key] ? { ...e, [key]: "" } : e));
  }

  async function remove() {
    const currentToken = sync?.getToken();
    if (!currentToken || !sync) {
      setError("Your session expired. Sign in again on the General tab.");
      setConfirmDelete(false);
      return;
    }
    const currentKey = accountCacheKey(user?.id, currentToken);
    setError("");
    setNotice("");
    setPhase("saving");
    try {
      await sync.getApi().deleteMyCard(currentToken);
      if (sync.getToken() !== currentToken) return;
      setAccountCache(currentKey, "card", null);
      dirtyRef.current = false;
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
      <section aria-label="Preview of your card" className="mx-auto max-w-[34rem] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-1">
          <div>
            <h2>{savedSlug ? "Your card" : "Draft of your card"}</h2>
            <p className="text-[0.875rem] text-muted">{previewNote(card, savedSlug === null ? null : (getCachedAccount(cacheKey, "card") ?? null))}</p>
          </div>
          {shareUrl && (
            <a href={shareUrl} target="_blank" rel="noreferrer" className="btn min-h-11 px-4 text-sm">
              <Icon name="externalLink" className="size-4" strokeWidth={2} />
              Open page
            </a>
          )}
        </div>
        {/* No QR code for an address that is still being changed: the old one stops working. */}
        <CardProfile
          card={previewOf(card, companyBrandColor)}
          url={card.slug === savedSlug ? shareUrl : null}
          nameAs="p"
        />
        {shareUrl && (
          <div className="space-y-2.5">
            <p className="label px-1">Share this card</p>
            <ShareBar
              title={[card.name, card.company].filter(Boolean).join(", ") || "Visiting card"}
              message={cardShareMessage({ isOwner: true })}
              url={shareUrl}
              compact
              ariaLabel="Share your visiting card"
            />
          </div>
        )}
      </section>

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
                dirtyRef.current = true;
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
          <TextInput
            label="LinkedIn (optional)"
            value={card.linkedin ?? ""}
            error={fieldErrors.linkedin}
            placeholder="linkedin.com/in/your-handle"
            onChange={(linkedin) => updateField("linkedin", linkedin || undefined)}
          />
          <TextInput
            label="Calendly (optional)"
            value={card.calendly ?? ""}
            error={fieldErrors.calendly}
            placeholder="calendly.com/your-name"
            onChange={(calendly) => updateField("calendly", calendly || undefined)}
          />
          <div>
            <span aria-hidden="true" className="label mb-1.5">
              Visibility
            </span>
            <PillSelect
              label="Visibility"
              fill
              className="field"
              options={VISIBILITY_OPTIONS}
              value={card.visibility}
              onChange={(visibility) => updateField("visibility", visibility)}
            />
          </div>
        </div>

        <div className="space-y-4 rounded-[20px] border border-hairline bg-panel-subtle p-4">
          <div className="space-y-2 border-b border-hairline pb-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="card-photo-url" className="label">
                Profile photo (optional)
              </label>
              <label className="btn min-h-9 cursor-pointer px-3 text-xs">
                <Icon name="upload" className="size-3.5" strokeWidth={2.2} />
                Upload photo
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="sr-only"
                  onChange={async (event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (!file) return;
                    setPhotoError("");
                    if (file.size > 4_000_000) {
                      setPhotoError("Choose a photo smaller than 4 MB.");
                      return;
                    }
                    try {
                      const resized = await resizePhotoDataUrl(file);
                      if (!safeProfilePhotoSrc(resized) || resized.length > 140_000) {
                        setPhotoError("Photo could not be compressed small enough. Try another image.");
                        return;
                      }
                      updateField("photoUrl", resized);
                    } catch {
                      setPhotoError("Could not read this image. Try a PNG, JPG, or WebP.");
                    }
                  }}
                />
              </label>
            </div>
            <div className="flex items-center gap-2.5">
              {safeProfilePhotoSrc(card.photoUrl) && (
                <img
                  src={safeProfilePhotoSrc(card.photoUrl)!}
                  alt="Profile photo preview"
                  className="size-11 shrink-0 rounded-full border border-hairline object-cover"
                />
              )}
              <input
                id="card-photo-url"
                className={`field min-h-11 flex-1 ${fieldErrors.photoUrl || photoError ? "border-danger" : ""}`}
                value={card.photoUrl ?? ""}
                aria-invalid={Boolean(fieldErrors.photoUrl || photoError)}
                placeholder="https://example.com/your-photo.jpg"
                onChange={(event) => {
                  setPhotoError("");
                  updateField("photoUrl", event.target.value || undefined);
                }}
              />
              {card.photoUrl && (
                <button
                  type="button"
                  className="btn btn-quiet min-h-11 px-3 text-xs"
                  onClick={() => {
                    setPhotoError("");
                    updateField("photoUrl", undefined);
                  }}
                >
                  Clear
                </button>
              )}
            </div>
            {(fieldErrors.photoUrl || photoError) && (
              <p className="text-[0.8125rem] font-semibold text-danger">{photoError || fieldErrors.photoUrl}</p>
            )}
            <p className="text-[0.75rem] text-muted">
              Shown as a portrait on your flipping card and as the preview image when shared (https:// URLs).
            </p>
          </div>

          <BrandColorPicker
            label="Card brand colour"
            value={card.brandColor ?? ""}
            fallbackColor={isValidHexColor(companyBrandColor) ? companyBrandColor : undefined}
            error={fieldErrors.brandColor}
            hint={
              companyBrandColor
                ? `Leave blank to inherit your company brand colour (${companyBrandColor.toUpperCase()}).`
                : "Adapts the flipping card front face, contact chips, traces, and back QR accent."
            }
            onChange={(hex) => updateField("brandColor", hex || undefined)}
          />

          <div className="space-y-2 border-t border-hairline pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="card-logo-url" className="label">
                Company logo (optional)
              </label>
              <label className="btn min-h-9 cursor-pointer px-3 text-xs">
                <Icon name="upload" className="size-3.5" strokeWidth={2.2} />
                Upload PNG/JPG
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="sr-only"
                  onChange={async (event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (!file) return;
                    setLogoError("");
                    if (file.size > 500_000) {
                      setLogoError("Choose an image smaller than 500 KB.");
                      return;
                    }
                    try {
                      const resized = await resizeLogoDataUrl(file);
                      if (!safeLogoSrc(resized)) {
                        setLogoError("Unsupported image format.");
                        return;
                      }
                      updateField("logoUrl", resized);
                    } catch {
                      setLogoError("Could not read this image. Try a PNG or JPG.");
                    }
                  }}
                />
              </label>
            </div>
            <div className="flex items-center gap-2">
              <input
                id="card-logo-url"
                className={`field min-h-11 flex-1 ${fieldErrors.logoUrl || logoError ? "border-danger" : ""}`}
                value={card.logoUrl ?? ""}
                aria-invalid={Boolean(fieldErrors.logoUrl || logoError)}
                placeholder="https://company.com/logo.png"
                onChange={(event) => {
                  setLogoError("");
                  updateField("logoUrl", event.target.value || undefined);
                }}
              />
              {card.logoUrl && (
                <button
                  type="button"
                  className="btn btn-quiet min-h-11 px-3 text-xs"
                  onClick={() => {
                    setLogoError("");
                    updateField("logoUrl", undefined);
                  }}
                >
                  Clear
                </button>
              )}
            </div>
            {(fieldErrors.logoUrl || logoError) && (
              <p className="text-[0.8125rem] font-semibold text-danger">{logoError || fieldErrors.logoUrl}</p>
            )}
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
            onChange={(event) => {
              dirtyRef.current = true;
              setCard((c) => ({ ...c, leadForm: event.target.checked }));
            }}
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

/** Scales an uploaded logo to a crisp 160px PNG data URL under the API's size cap. */
async function resizeLogoDataUrl(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  try {
    const maxEdge = 160;
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas unavailable");
    ctx.drawImage(bitmap, 0, 0, width, height);
    return canvas.toDataURL("image/png");
  } finally {
    bitmap.close();
  }
}

/** Center-crops and scales a profile photo to a crisp 240x240 JPEG under the API's size cap. */
async function resizePhotoDataUrl(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  try {
    const size = 240;
    const side = Math.min(bitmap.width, bitmap.height);
    const sx = (bitmap.width - side) / 2;
    const sy = (bitmap.height - side) / 2;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas unavailable");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, size, size);
    ctx.drawImage(bitmap, sx, sy, side, side, 0, 0, size, size);
    const jpeg = canvas.toDataURL("image/jpeg", 0.86);
    return jpeg.length <= 140_000 ? jpeg : canvas.toDataURL("image/jpeg", 0.72);
  } finally {
    bitmap.close();
  }
}
