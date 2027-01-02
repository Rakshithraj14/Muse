import type { AiScan, ContactFields, Lead, ScanQuota } from "@leadlens/shared";
import { useEffect, useRef, useState } from "react";
import { Brackets } from "../components/Brackets";
import { CameraCapture } from "../components/CameraCapture";
import { Icon } from "../components/Icon";
import { LeadForm } from "../components/LeadForm";
import { PhotoCrop } from "../components/PhotoCrop";
import { PhotoPicker } from "../components/PhotoPicker";
import { PhotoReading } from "../components/PhotoReading";
import { NoScansNotice, ScansLeftChip } from "../components/ScansLeft";
import { UpgradeNotice } from "../components/UpgradeNotice";
import { SpaceSwitcher } from "../components/team/SpaceSwitcher";
import { consentStore, useConsent } from "../consent";
import {
  accountCacheKey,
  beginAccountRead,
  commitAccountRead,
  getCachedAccount,
  setAccountCache,
} from "../core/account-cache";
import { CardReview } from "../core/card-review";
import { likelyEventId } from "../core/events";
import {
  changedFields,
  CONTACT_KEYS,
  EMPTY_FIELDS,
  hasContactField,
  type LeadFields,
} from "../core/lead-fields";
import { getLeadScore } from "../core/lead-score";
import { createId } from "../core/local-list";
import { dataUrlToBase64 } from "../core/photo-upload";
import { fillBlanks, parseQrText, type QrContact } from "../core/qr-contact";
import type { CardReading } from "../core/read-card";
import { ApiError } from "../core/sync/api-client";
import { eventStore, leadStore, titleOf } from "../leads";
import { createThumbnail, withoutCard, type Photo } from "../photo";
import { sync, useSyncStatus } from "../sync";
import { team, useScanTeam } from "../team";

function countFoundFields(fields: LeadFields, typed: Partial<LeadFields>): number {
  return CONTACT_KEYS.filter((key) => fields[key].trim() && !(key in typed)).length;
}

function shareWithTeam(leadId: string, name: string): string {
  try {
    team!.share([leadId]);
    return `${name} gets it as soon as it is synced.`;
  } catch (error) {
    console.warn("The lead could not be noted for sharing.", error);
    return `It could not be shared with ${name}, because browser storage is full.`;
  }
}

function suggestedEventId(): string | null {
  return likelyEventId(eventStore.list(), leadStore.list(), new Date());
}

export function ScanView() {
  const [pasting, setPasting] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [photo, setPhoto] = useState<Photo | null>(null);
  /** Made once per photo the user takes or picks, so that reading it again counts as one scan. */
  const [scanId, setScanId] = useState(createId);
  /** The whole photo, kept only when no card was found in it, for cropping by hand. */
  const [adjustable, setAdjustable] = useState<Photo | null>(null);
  const [adjusting, setAdjusting] = useState(false);
  const [draft, setDraft] = useState<LeadFields | null>(null);
  /** What the form holds right now. */
  const typing = useRef<LeadFields | null>(null);
  /** What the user typed before reading the same card again, to go on top of the new reading. */
  const [typed, setTyped] = useState<Partial<LeadFields>>({});
  /** The form to return to if that reading is cancelled. */
  const [interrupted, setInterrupted] = useState<{
    draft: LeadFields;
    photo: Photo | null;
    adjustable: Photo | null;
  } | null>(null);
  const [fromScan, setFromScan] = useState(false);
  /** The print of the card was not read, as no scans were left. */
  const [isCodeOnly, setIsCodeOnly] = useState(false);
  const [cardText, setCardText] = useState("");
  const [pickerError, setPickerError] = useState("");
  const [status, setStatus] = useState("");
  const [hint, setHint] = useState("");
  const activeTeam = useScanTeam();
  const consent = useConsent();
  const account = useSyncStatus();
  const user = account?.user ?? null;
  const token = user && sync ? sync.getToken() : null;
  const cacheKey = accountCacheKey(user?.id, token);
  const [quota, setQuota] = useState<ScanQuota | null>(
    () => getCachedAccount(cacheKey, "quota") ?? null,
  );
  const [aiResult, setAiResult] = useState<AiScan | null>(null);
  const [aiPatch, setAiPatch] = useState<{ version: number; contact: ContactFields; pitch?: string } | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState("");
  const [aiReview] = useState(() => new CardReview());
  const aiPatchVersionRef = useRef(0);

  useEffect(() => {
    if (!user || !sync || !token) {
      setQuota(null);
      return;
    }
    setQuota(getCachedAccount(cacheKey, "quota") ?? null);
    let active = true;
    const reqSeq = beginAccountRead();
    sync
      .getApi()
      .getScanQuota(token)
      .then((q) => {
        const committed = commitAccountRead(cacheKey, "quota", q, reqSeq);
        if (active && committed) setQuota(q);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [user?.id, token, cacheKey]);

  async function runAiReview() {
    if (!photo || !sync) return;
    const currentToken = sync.getToken();
    if (!currentToken) {
      setAiError("Session expired. Sign in again in Settings to run AI review.");
      return;
    }
    const currentKey = accountCacheKey(user?.id, currentToken);
    // Use the readable card preview (1200px JPEG), not the tiny localStorage thumbnail.
    const encoded = dataUrlToBase64(photo.previewUrl);
    if (!encoded) {
      setAiError("Could not prepare this image for AI review.");
      return;
    }
    setAiBusy(true);
    setAiError("");
    const outcome = await aiReview.run((id) => sync!.getApi().aiScan(currentToken, id, encoded));
    const latestQuota =
      "result" in outcome ? outcome.result.quota : outcome.error instanceof ApiError ? outcome.error.quota : null;
    if (latestQuota && sync.getToken() === currentToken) {
      setAccountCache(currentKey, "quota", latestQuota);
      setQuota(latestQuota);
    }
    // The user went on to another card, whose form must not get this one's details.
    if (!outcome.isCurrent) return;
    setAiBusy(false);
    if ("error" in outcome) {
      const { error } = outcome;
      setAiError(error instanceof ApiError ? error.message : "AI review could not be reached. Your OCR fields are still safe.");
      return;
    }
    if (sync.getToken() !== currentToken) return;
    const { result } = outcome;
    setAiResult(result);
    aiPatchVersionRef.current += 1;
    setAiPatch({
      version: aiPatchVersionRef.current,
      contact: result.contact,
      pitch: result.score?.pitch,
    });
  }

  /** Also forgets a review that is still running, as its card is leaving the screen. */
  function leaveAiReview() {
    aiReview.leave();
    setAiResult(null);
    setAiPatch(null);
    setAiError("");
    setAiBusy(false);
  }

  function openCamera() {
    setStatus("");
    setPickerError("");
    leavePhoto();
    setCameraOpen(true);
  }

  /** A new photo may show someone else's card, so nothing typed for the last one is kept. */
  function showPhoto(next: Photo) {
    setTyped({});
    setInterrupted(null);
    setStatus("");
    setPickerError("");
    setCameraOpen(false);
    leaveAiReview();
    setScanId(createId());
    setPhoto(next);
    setAdjustable(next.card ? null : next);
  }

  function leavePhoto() {
    setPhoto(null);
    setAdjustable(null);
    setAdjusting(false);
  }

  function readAdjusted(next: Photo) {
    setAdjusting(false);
    if (draft) {
      const edits = { ...typed, ...changedFields(draft, typing.current ?? draft) };
      setTyped(edits);
      setInterrupted({ draft: { ...draft, ...edits }, photo, adjustable });
      setDraft(null);
    }
    // The review stays until there is a new reading, as cancelling goes back to this form. What it
    // has filled in so far is in the draft above.
    setAiPatch(null);
    setPhoto(next);
  }

  /** Leaves the camera or a photo. Goes back to the form if the card was being read again. */
  function leaveReading() {
    setCameraOpen(false);
    leavePhoto();
    if (!interrupted) return;
    setDraft(interrupted.draft);
    setPhoto(interrupted.photo);
    setAdjustable(interrupted.adjustable);
    setInterrupted(null);
  }

  /** Once no scans are left. The photo stays with the lead, but cropping it is of no use. */
  function typeFromPhoto() {
    if (interrupted) return leaveReading();
    setAdjustable(null);
    enterByHand();
  }

  function reviewReading(reading: CardReading | null, code: QrContact | null, isOverLimit = false) {
    // The card that was cut out had no text, so the whole photo was read instead.
    if (reading && photo?.card && !reading.located) {
      const whole = withoutCard(photo);
      setPhoto(whole);
      setAdjustable((current) => current ?? whole);
    }
    if (reading) reviewFields(code ? fillBlanks(reading.fields, code.fields) : reading.fields, code?.notes);
    else if (code) reviewCode(code);
    setIsCodeOnly(isOverLimit);
  }

  function reviewCode({ fields, notes }: QrContact, kept = typed) {
    // The code was read, so the edges of the card do not matter.
    setAdjustable(null);
    setCameraOpen(false);
    reviewFields(fields, notes, kept);
  }

  function closeDraft() {
    setDraft(null);
    setTyped({});
    setFromScan(false);
    leaveAiReview();
    // Going back to the photo would read it again.
    leavePhoto();
  }

  function enterByHand() {
    setStatus("");
    setPickerError("");
    setHint("");
    setFromScan(false);
    setIsCodeOnly(false);
    setDraft({ ...EMPTY_FIELDS, eventId: suggestedEventId() });
  }

  function reviewFields(fields: ContactFields, notes = "", kept = typed) {
    const next = { ...EMPTY_FIELDS, ...fields, notes, eventId: suggestedEventId(), ...kept };
    leaveAiReview();
    setTyped(kept);
    setInterrupted(null);
    setStatus("");
    setFromScan(true);
    setIsCodeOnly(false);
    setHint(
      hasContactField(next)
        ? "Check each captured field and fix anything that was misread."
        : "No contact details were found. Fill them in below, or go back and try a clearer photo.",
    );
    setDraft(next);
  }

  function save(fields: LeadFields, into: Lead | null) {
    const thumbnail = photo ? createThumbnail(photo) : undefined;
    // If the chosen lead was deleted in another tab meanwhile, this becomes a new one.
    const updated = into && leadStore.combine(into.id, { ...fields, thumbnail });
    const lead = updated ?? leadStore.add({ ...fields, thumbnail });
    // Already paid for with the AI review, so the leads page does not score it again.
    if (aiResult?.score && !getLeadScore(lead)) {
      try {
        leadStore.setScore(lead.id, aiResult.score, null);
      } catch (error) {
        console.warn("The lead was saved without its score.", error);
      }
    }
    closeDraft();
    setCardText("");
    setPasting(false);
    const saved = updated
      ? `${titleOf(updated)} was updated.`
      : photo && !lead.thumbnail
        ? "Lead saved on this device, without its photo because photo storage is full."
        : "Lead saved on this device.";
    setStatus(activeTeam ? `${saved} ${shareWithTeam(lead.id, activeTeam.name)}` : saved);
  }

  const crop = adjusting && adjustable && (
    <PhotoCrop photo={adjustable} onDone={readAdjusted} onCancel={() => setAdjusting(false)} />
  );

  if (draft) {
    const found = countFoundFields(draft, typed);
    // The form stays mounted behind the crop screen, so cancelling keeps what was typed.
    return (
      <>
        {crop}
        <div key="draft" hidden={Boolean(crop)} className="fade space-y-5">
          <div className="flex items-end justify-between gap-3">
            <div>
              <h1>{fromScan ? "Scan captured" : "New lead"}</h1>
              {hint && <p className="mt-1.5 text-[0.9375rem] text-muted">{hint}</p>}
            </div>
          </div>

          {fromScan && (
            <div className="stat-hero card-lock-flash flex items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                <div className="flex items-baseline gap-1">
                  <span className="numeral text-[3rem] text-lime-frame">{found}</span>
                  <span className="numeral text-[1.5rem] text-stat-hero-muted">
                    /{CONTACT_KEYS.length}
                  </span>
                </div>
                <div className="space-y-0.5">
                  <p className="font-heading text-[1.0625rem] font-extrabold text-stat-hero-ink">
                    {found === 0 ? "No fields found" : found === 1 ? "Field captured" : "Fields captured"}
                  </p>
                  <p className="text-[0.8125rem] text-stat-hero-muted">
                    {found > 0 ? "Tagged below until you edit" : "Add details manually below"}
                  </p>
                </div>
              </div>
              {photo ? (
                <img
                  src={photo.previewUrl}
                  alt="The scanned photo"
                  className="h-14 w-18 shrink-0 rounded-[14px] border border-white/15 object-cover"
                />
              ) : (
                <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-lime-frame/15 text-lime-frame">
                  <Icon name="checkCircle" className="size-6" strokeWidth={2} />
                </span>
              )}
            </div>
          )}

          {isCodeOnly && (
            <UpgradeNotice isAlert>
              Only the QR code was read, as your free card scans for this cycle are used. Type in the rest from the card.
            </UpgradeNotice>
          )}

          {adjustable && (
            <div className="flex items-center justify-between gap-3 text-[0.875rem] text-muted">
              <p>The card edges were not clear.</p>
              <button
                type="button"
                className="btn btn-quiet min-h-11 shrink-0 px-3 text-sm"
                onClick={() => setAdjusting(true)}
              >
                Adjust crop
              </button>
            </div>
          )}

          {photo && (
            <AiReviewCard
              hasAccount={Boolean(user)}
              quota={quota}
              result={aiResult}
              busy={aiBusy}
              error={aiError}
              hasConsent={Boolean(consent.aiPhotoConsentAt)}
              onGrantConsent={() => consentStore.grantAiPhotoConsent()}
              onRun={runAiReview}
            />
          )}

          <LeadForm
            initial={draft}
            typed={typed}
            onChange={(fields) => {
              typing.current = fields;
            }}
            aiPatch={aiPatch}
            revealScanned={fromScan}
            submitLabel="Save lead"
            cancelLabel="Back"
            onSave={save}
            onCancel={closeDraft}
          />
        </div>
      </>
    );
  }

  if (cameraOpen) {
    return (
      <CameraCapture
        onPhoto={showPhoto}
        onQr={(code) => reviewCode(code, {})}
        onCancel={leaveReading}
      />
    );
  }

  if (crop) return crop;

  if (photo) {
    return (
      <PhotoReading
        photo={photo}
        scanId={scanId}
        onRead={reviewReading}
        onAdjust={adjustable ? () => setAdjusting(true) : undefined}
        onRetake={openCamera}
        onPick={showPhoto}
        onByHand={typeFromPhoto}
        onCancel={leaveReading}
      />
    );
  }

  return (
    <div key="start" className="fade space-y-4 sm:space-y-5">
      <SpaceSwitcher prefix="Saving to" stays />
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <h1>Scan</h1>
          <div className="flex flex-wrap items-center gap-2">
            <ScansLeftChip />
            {quota && quota.limit > 0 && (
              <a
                href="#/settings?tab=ai"
                className="chip shrink-0 border-accent/45 bg-accent-soft text-accent-text"
                title={quota.shared ? "Shared team AI scans left this month" : "AI scans left this month"}
              >
                <Icon name="sparkles" className="size-3.5" strokeWidth={2.2} />
                {Math.max(0, quota.limit - quota.used)} {quota.shared ? "team AI left" : "AI left"}
              </a>
            )}
          </div>
        </div>
        <p className="mt-1.5 text-[0.9375rem] text-muted">
          Cards, badges and QR codes are read on this device. Only AI review, when you use it, sends the card photo away.
        </p>
      </div>

      {status && (
        <div
          role="status"
          className="fade flex flex-wrap items-center justify-between gap-3 rounded-[22px] border border-success/35 bg-success/12 px-4 py-3.5 text-text"
        >
          <span className="flex items-center gap-2.5 text-[0.9375rem] font-semibold">
            <Icon name="checkCircle" className="size-5 shrink-0 text-success" strokeWidth={2.2} />
            {status}
          </span>
          <div className="flex items-center gap-1">
            <a
              href={activeTeam && user ? "#/team" : "#/leads"}
              className="inline-flex min-h-11 items-center gap-1 rounded-full px-3 text-sm font-bold text-success hover:bg-success/15"
            >
              View leads
              <Icon name="arrowRight" className="size-4" strokeWidth={2.2} />
            </a>
            <button
              type="button"
              className="icon-btn"
              aria-label="Dismiss message"
              onClick={() => setStatus("")}
            >
              <Icon name="x" className="size-4" />
            </button>
          </div>
        </div>
      )}

      <NoScansNotice />

      <AdaptiveViewfinder />

      <div className="space-y-2.5">
        <div className="grid grid-cols-1 gap-3 min-[340px]:grid-cols-2">
          <button
            type="button"
            className="btn btn-primary min-h-14 w-full text-[1rem]"
            onClick={openCamera}
          >
            <Icon name="camera" className="size-5" strokeWidth={2.2} />
            Open camera
          </button>
          <PhotoPicker
            label="Choose photo"
            size="lg"
            className="w-full"
            onPick={showPhoto}
            onError={setPickerError}
          />
        </div>
        {pickerError && (
          <p
            role="alert"
            className="flex items-center gap-2 rounded-[18px] border border-danger/35 bg-danger/10 px-4 py-3 text-sm font-semibold text-danger"
          >
            <Icon name="alertCircle" className="size-4 shrink-0" />
            {pickerError}
          </p>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <button
          type="button"
          className="panel panel-interactive flex cursor-pointer flex-col items-start gap-2.5 rounded-[22px] p-3.5 text-left sm:flex-row sm:items-center sm:gap-3 sm:p-4"
          aria-expanded={pasting}
          onClick={() => setPasting(!pasting)}
        >
          <span className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-panel-subtle text-text">
            <Icon name="clipboard" className="size-4.5" strokeWidth={2} />
          </span>
          <span className="min-w-0">
            <span className="block text-[0.9375rem] leading-snug font-bold text-text">Paste text</span>
            <span className="block text-[0.75rem] text-muted">Card or email</span>
          </span>
        </button>

        <button
          type="button"
          className="panel panel-interactive flex cursor-pointer flex-col items-start gap-2.5 rounded-[22px] p-3.5 text-left sm:flex-row sm:items-center sm:gap-3 sm:p-4"
          onClick={enterByHand}
        >
          <span className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-panel-subtle text-text">
            <Icon name="pencil" className="size-4.5" strokeWidth={2} />
          </span>
          <span className="min-w-0">
            <span className="block text-[0.9375rem] leading-snug font-bold text-text">Enter by hand</span>
            <span className="block text-[0.75rem] text-muted">Manual entry</span>
          </span>
        </button>
      </div>

      {pasting && (
        <div className="fade panel space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="paste-text-input" className="label text-[0.9375rem]">
              Paste contact text
            </label>
            <button
              type="button"
              className="icon-btn -mr-1.5"
              aria-label="Close paste text"
              onClick={() => setPasting(false)}
            >
              <Icon name="x" className="size-4" />
            </button>
          </div>
          <textarea
            id="paste-text-input"
            className="field resize-none leading-relaxed"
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
            onClick={() => reviewCode(parseQrText(cardText))}
          >
            Read text
            <Icon name="arrowRight" className="size-4" strokeWidth={2.2} />
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2 pt-1 text-[0.8125rem] font-medium text-muted">
        <span className="inline-flex items-center gap-1.5">
          <Icon name="lock" className="size-3.5 text-accent-text" strokeWidth={2} />
          Private on-device OCR
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Icon name="wifi" className="size-3.5 text-accent-text" strokeWidth={2} />
          Offline after first scan
        </span>
      </div>

      {!consent.scannedInfoAcknowledgedAt && (
        <div className="panel flex flex-wrap items-center justify-between gap-3 p-4 text-[0.8125rem]">
          <p className="min-w-0 flex-1 leading-relaxed text-body">
            Only scan cards and badges you have permission to save. Free OCR stays on this device;
            see our{" "}
            <a href="#/privacy" className="font-bold text-accent-text underline underline-offset-2">
              Privacy Policy
            </a>{" "}
            and{" "}
            <a href="#/terms" className="font-bold text-accent-text underline underline-offset-2">
              Terms
            </a>
            .
          </p>
          <button
            type="button"
            className="btn min-h-9 shrink-0 px-3.5 text-xs"
            onClick={() => consentStore.acknowledgeScannedInfo()}
          >
            Got it
          </button>
        </div>
      )}
    </div>
  );
}

/** Single universal viewfinder accepting both landscape cards and upright badges. */
function AdaptiveViewfinder() {
  return (
    <div className="viewfinder flex aspect-[16/9.2] items-center justify-center sm:aspect-[16/10.4]">
      <div className="absolute top-3 left-3.5 z-10 inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 text-[0.6875rem] font-bold tracking-[0.06em] text-[#e8ece0] uppercase backdrop-blur-sm">
        <span aria-hidden="true" className="size-1.5 rounded-full bg-lime-frame" />
        Auto · Card, Badge, QR
      </div>

      <Brackets className="inset-4 top-12 sm:inset-5 sm:top-13" />
      <div aria-hidden="true" className="scan-sweep" />

      {/* Subtle upright badge outline overlapping the landscape card outline */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-11 bottom-5 aspect-[0.72] rounded-2xl border border-dashed border-lime-frame/35"
      />
      <div className="relative mt-5 flex aspect-[1.6] w-[72%] max-w-[21rem] flex-col items-center justify-center gap-2.5 rounded-2xl border border-dashed border-lime-frame/65 bg-[#0b0d08]/70 px-4 py-3 text-center backdrop-blur-[1px]">
        <span className="flex size-11 items-center justify-center rounded-2xl bg-lime-frame text-[#0b0d06]">
          <Icon name="aperture" className="size-5.5" strokeWidth={2.2} />
        </span>
        <div className="space-y-0.5">
          <p className="font-heading text-[0.9375rem] font-extrabold text-[#f5f7f0]">
            Frame a card, badge or QR
          </p>
          <p className="text-[0.75rem] text-[#a5ac9a]">Auto-crops landscape or portrait</p>
        </div>
      </div>
    </div>
  );
}

const RATING_STYLE = {
  hot: "border-danger/45 bg-danger/12 text-danger",
  warm: "border-warning/45 bg-warning/12 text-warning",
  cold: "border-border bg-pill text-muted",
} as const;

function AiReviewCard({
  hasAccount,
  quota,
  result,
  busy,
  error,
  hasConsent,
  onGrantConsent,
  onRun,
}: {
  hasAccount: boolean;
  quota: ScanQuota | null;
  result: AiScan | null;
  busy: boolean;
  error: string;
  hasConsent: boolean;
  onGrantConsent: () => void;
  onRun: () => void;
}) {
  const [confirmingConsent, setConfirmingConsent] = useState(false);
  const [consentChecked, setConsentChecked] = useState(false);
  if (!hasAccount) return null;
  const remaining = quota ? Math.max(0, quota.limit - quota.used) : 0;

  if (result) {
    return (
      <section className="panel fade space-y-3 border-accent/40">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[0.875rem] font-bold text-text">
            <Icon name="sparkles" className="size-4 text-accent-text" strokeWidth={2.2} />
            AI review complete
          </span>
          {result.score && (
            <span className={`chip uppercase ${RATING_STYLE[result.score.rating]}`}>
              {result.score.rating} · {result.score.points}
            </span>
          )}
        </div>
        {result.score ? (
          <div className="space-y-2 text-[0.875rem] leading-relaxed">
            <p className="text-body">{result.score.why}</p>
            {result.score.pitch && (
              <p className="rounded-[16px] border border-hairline bg-panel-subtle px-3.5 py-2.5 text-text">
                <span className="font-bold">Suggested pitch: </span>
                {result.score.pitch}
              </p>
            )}
          </div>
        ) : (
          <p className="text-[0.875rem] text-muted">
            This card has no score. Scores and pitches need your company profile, which you can check in{" "}
            <a href="#/settings?tab=ai" className="font-semibold text-accent-text hover:underline">
              Settings
            </a>
            .
          </p>
        )}
      </section>
    );
  }

  if (quota && quota.limit === 0) {
    return (
      <UpgradeNotice>With a paid plan, AI fills in missed fields and rates how well the lead fits.</UpgradeNotice>
    );
  }

  function requestReview() {
    if (hasConsent) {
      onRun();
      return;
    }
    setConsentChecked(false);
    setConfirmingConsent(true);
  }

  function confirmAndSend() {
    if (!consentChecked) return;
    onGrantConsent();
    setConfirmingConsent(false);
    onRun();
  }

  return (
    <div
      className="panel space-y-3"
      onKeyDown={(event) => {
        if (event.key === "Escape" && confirmingConsent) setConfirmingConsent(false);
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-[0.875rem] font-bold text-text">AI review</p>
          <p className="text-[0.8125rem] text-muted">
            {quota
              ? quota.shared
                ? `${remaining} of ${quota.limit} left in ${quota.teamName ? `${quota.teamName} team pool` : "team pool"}.`
                : `${remaining} of ${quota.limit} scans left this month.`
              : "Score fit and fill missed fields."}
          </p>
        </div>
        {!confirmingConsent && (
          <button
            type="button"
            className="btn min-h-11 px-4 text-xs"
            disabled={busy || (quota !== null && remaining === 0)}
            onClick={requestReview}
          >
            <Icon name="sparkles" className="size-3.5 text-accent-text" strokeWidth={2.2} />
            {busy ? "Reviewing..." : "Review with AI"}
          </button>
        )}
      </div>

      {confirmingConsent && (
        <div className="fade space-y-3 rounded-[18px] border border-accent/40 bg-accent-soft p-3.5 text-[0.8125rem]">
          <p className="leading-relaxed text-body">
            Review with AI sends this cropped card photo to our API and third-party AI provider
            (GPUNET, or Gemini if configured) to read and score it. The image is not permanently
            saved by AI review. See the{" "}
            <a href="#/privacy" className="font-bold text-accent-text underline underline-offset-2">
              Privacy Policy
            </a>
            .
          </p>
          <label className="flex cursor-pointer items-start gap-2.5 text-text">
            <input
              type="checkbox"
              className="mt-0.5 size-4 shrink-0 accent-accent"
              checked={consentChecked}
              onChange={(event) => setConsentChecked(event.target.checked)}
            />
            <span className="font-semibold leading-snug">
              I have permission to process this card&apos;s personal details with AI.
            </span>
          </label>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn btn-primary min-h-10 px-4 text-xs"
              disabled={!consentChecked || busy}
              onClick={confirmAndSend}
            >
              Send to AI
            </button>
            <button
              type="button"
              className="btn min-h-10 px-3.5 text-xs"
              onClick={() => setConfirmingConsent(false)}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="text-[0.8125rem] font-semibold text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
