import {
  cloneDefaultRatingMailTemplates,
  COMMON_TIMEZONES,
  MAIL_PLACEHOLDERS,
  WEEKDAY_OPTIONS,
  type MailOverview,
  type MailScheduleSettings,
  type MailSuppressionReason,
  type RatingMailTemplates,
} from "@leadlens/shared/mail";
import { MESSAGE_RATINGS, type MessageRating } from "@leadlens/shared/messages";
import {
  mailScheduleSettingsSchema,
  mailSuppressionAddSchema,
  ratingMailTemplatesSchema,
} from "@leadlens/shared/schemas";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  buildLocalMailPreview,
  currentOAuthRedirectUri,
  emptyMailOverview,
  formatQueueStatus,
  formatSuppressionReason,
  GMAIL_OAUTH_STATE_KEY,
  readGmailOAuthReturn,
} from "../core/scheduled-mail";
import { ApiError } from "../core/sync/api-client";
import { useEvents, useLeads } from "../leads";
import { usePlan } from "../plan";
import { sync, useSyncStatus } from "../sync";
import { Icon } from "./Icon";

const RATING_BADGE: Record<MessageRating, string> = {
  hot: "border-danger/45 bg-danger/12 text-danger",
  warm: "border-warning/45 bg-warning/12 text-warning",
  cold: "border-border bg-pill text-muted",
};

const RATING_SUMMARY: Record<MessageRating, string> = {
  cold: "Polite keep-in-touch with website, WhatsApp, and Calendly links",
  warm: "Personalised follow-up referencing event, company, and AI pitch",
  hot: "Strong meeting ask with a direct 15-minute call invite",
};

const SUPPRESSION_REASONS: ReadonlyArray<{ value: MailSuppressionReason; label: string }> = [
  { value: "manual", label: "Manual" },
  { value: "unsubscribe", label: "Unsubscribed" },
  { value: "bounce", label: "Bounced" },
  { value: "reply", label: "Replied" },
];

export function ScheduledMailPanel() {
  const account = useSyncStatus();
  const user = account?.user ?? null;
  const token = user && sync ? sync.getToken() : null;
  const { hasPaidAccess } = usePlan();
  const leads = useLeads();
  const events = useEvents();

  const [overview, setOverview] = useState<MailOverview>(() => emptyMailOverview());
  const [settings, setSettings] = useState<MailScheduleSettings>(() => emptyMailOverview().settings);
  const [templates, setTemplates] = useState<RatingMailTemplates>(() => emptyMailOverview().templates);
  const [activeRating, setActiveRating] = useState<MessageRating>("cold");
  const [previewLeadId, setPreviewLeadId] = useState<string>("sample");
  const [previewRating, setPreviewRating] = useState<MessageRating>("cold");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [confirmResetTemplates, setConfirmResetTemplates] = useState(false);

  const [suppEmail, setSuppEmail] = useState("");
  const [suppReason, setSuppReason] = useState<MailSuppressionReason>("manual");
  const [suppError, setSuppError] = useState("");

  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const oauthHandledRef = useRef(false);

  async function refreshOverview(activeToken: string) {
    if (!sync) return;
    const data = await sync.getApi().getMailOverview(activeToken);
    setOverview(data);
    setSettings(data.settings);
    setTemplates(data.templates);
  }

  useEffect(() => {
    if (!user || !sync || !token) return;
    let active = true;
    setLoading(true);
    setError("");
    sync
      .getApi()
      .getMailOverview(token)
      .then((data) => {
        if (!active) return;
        setOverview(data);
        setSettings(data.settings);
        setTemplates(data.templates);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(err instanceof ApiError ? err.message : "Could not load Gmail mail settings.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user?.id, token]);

  // Finish Google OAuth authorization code exchange if redirected back with ?code=&state=.
  useEffect(() => {
    if (!user || !sync || !token || oauthHandledRef.current) return;
    let savedState: string | null = null;
    try {
      savedState = window.sessionStorage.getItem(GMAIL_OAUTH_STATE_KEY);
    } catch {
      savedState = null;
    }
    const returned = readGmailOAuthReturn(window.location.search, savedState);
    if (!returned) return;
    oauthHandledRef.current = true;
    try {
      window.sessionStorage.removeItem(GMAIL_OAUTH_STATE_KEY);
    } catch {
      // Ignore storage errors.
    }
    const cleanUrl = `${window.location.pathname}${window.location.hash || "#/settings?tab=mail"}`;
    window.history.replaceState(null, "", cleanUrl);

    if (returned.error) {
      setError(
        returned.error === "access_denied"
          ? "Gmail connection was cancelled. You can reconnect anytime or use Outlook mailto fallback."
          : `Google sign-in returned an error: ${returned.error}`,
      );
      return;
    }

    setBusy("connect");
    setError("");
    sync
      .getApi()
      .completeGmailOAuth(token, {
        code: returned.code,
        redirectUri: currentOAuthRedirectUri(),
        state: returned.state,
      })
      .then(async (connection) => {
        setNotice(`Connected ${connection.email ?? "Gmail"} with gmail.send access. Refresh token encrypted at rest.`);
        await refreshOverview(token);
      })
      .catch((err: unknown) => {
        setError(err instanceof ApiError ? err.message : "Could not complete Gmail connection.");
      })
      .finally(() => setBusy(null));
  }, [user?.id, token]);

  const previewLead = useMemo(
    () => (previewLeadId === "sample" ? null : leads.find((item) => item.id === previewLeadId) ?? null),
    [previewLeadId, leads],
  );

  const previewDraft = useMemo(
    () =>
      buildLocalMailPreview({
        lead: previewLead,
        events,
        rating: previewRating,
        settings,
        templates,
        senderName: user?.name || undefined,
      }),
    [previewLead, events, previewRating, settings, templates, user?.name],
  );

  const queueCounts = useMemo(() => {
    const counts = { pending: 0, sent: 0, retry: 0, attention: 0 };
    for (const item of overview.queue) {
      if (item.status === "pending" || item.status === "sending") counts.pending++;
      else if (item.status === "sent") counts.sent++;
      else if (item.status === "retry") counts.retry++;
      else if (item.status === "failed" || item.status === "stopped" || item.status === "suppressed") {
        counts.attention++;
      }
    }
    return counts;
  }, [overview.queue]);

  const ratedLeadCount = useMemo(
    () => leads.filter((lead) => Boolean(lead.email.trim()) && Boolean(lead.scoreRating)).length,
    [leads],
  );

  const capPct =
    overview.dailyCap > 0 ? Math.min(100, Math.round((overview.sentToday / overview.dailyCap) * 100)) : 0;

  const isConnected = overview.connection.status === "connected";
  const needsReconnect = overview.connection.needsReconnect;

  function setFieldError(key: string, message: string) {
    setFieldErrors((current) => ({ ...current, [key]: message }));
  }

  function clearFeedback() {
    setError("");
    setNotice("");
    setFieldErrors({});
  }

  async function handleConnectGmail() {
    if (!user || !sync || !token) return;
    clearFeedback();
    setBusy("connect");
    try {
      const { url, state } = await sync.getApi().startGmailOAuth(token, currentOAuthRedirectUri());
      try {
        window.sessionStorage.setItem(GMAIL_OAUTH_STATE_KEY, state);
      } catch {
        // Ignore storage errors.
      }
      window.location.assign(url);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not start Gmail OAuth flow.");
      setBusy(null);
    }
  }

  async function handleDisconnectGmail() {
    if (!user || !sync || !token) return;
    clearFeedback();
    setConfirmDisconnect(false);
    setBusy("disconnect");
    try {
      await sync.getApi().disconnectGmail(token);
      await refreshOverview(token);
      setNotice("Gmail disconnected and scheduled sending paused.");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not disconnect Gmail.");
    } finally {
      setBusy(null);
    }
  }

  function toggleDay(day: number) {
    clearFeedback();
    setSettings((current) => {
      const exists = current.daysOfWeek.includes(day);
      const next = exists
        ? current.daysOfWeek.filter((d) => d !== day)
        : [...current.daysOfWeek, day];
      return { ...current, daysOfWeek: next };
    });
  }

  function toggleRating(rating: MessageRating) {
    clearFeedback();
    setSettings((current) => {
      const exists = current.ratings.includes(rating);
      const next = exists ? current.ratings.filter((r) => r !== rating) : [...current.ratings, rating];
      return { ...current, ratings: next };
    });
  }

  async function handleSaveSettings() {
    clearFeedback();
    const parsed = mailScheduleSettingsSchema.safeParse(settings);
    if (!parsed.success) {
      const nextErrors: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path.join(".") || "settings";
        if (!nextErrors[key]) nextErrors[key] = issue.message;
      }
      setFieldErrors(nextErrors);
      setError(parsed.error.issues[0]?.message ?? "Check your schedule settings before saving.");
      return;
    }
    if (parsed.data.enabled && !settings.previewConfirmedAt) {
      setFieldError("enabled", "Confirm your email preview below before enabling scheduled sends.");
      setError("Confirm your email preview below before enabling scheduled sends.");
      return;
    }
    if (!user || !sync || !token) {
      setNotice("Validated locally. Sign in to save schedule settings to your account.");
      return;
    }
    setBusy("settings");
    try {
      const saved = await sync.getApi().saveMailSettings(token, parsed.data);
      setSettings(saved);
      setOverview((current) => ({ ...current, settings: saved, dailyCap: saved.dailyCap }));
      setNotice("Schedule settings saved.");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not save schedule settings.");
    } finally {
      setBusy(null);
    }
  }

  function updateTemplate(field: "subject" | "body", value: string) {
    clearFeedback();
    setTemplates((current) => ({
      ...current,
      [activeRating]: {
        ...current[activeRating],
        [field]: value,
      },
    }));
  }

  function insertPlaceholder(placeholder: string) {
    const textarea = bodyRef.current;
    const currentBody = templates[activeRating].body;
    if (!textarea) {
      updateTemplate("body", `${currentBody}${currentBody.endsWith(" ") ? "" : " "}${placeholder}`);
      return;
    }
    const start = textarea.selectionStart ?? currentBody.length;
    const end = textarea.selectionEnd ?? currentBody.length;
    updateTemplate("body", `${currentBody.slice(0, start)}${placeholder}${currentBody.slice(end)}`);
    requestAnimationFrame(() => {
      textarea.focus();
      const cursor = start + placeholder.length;
      textarea.setSelectionRange(cursor, cursor);
    });
  }

  async function handleSaveTemplates() {
    clearFeedback();
    const parsed = ratingMailTemplatesSchema.safeParse(templates);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Check your templates before saving.");
      return;
    }
    if (!user || !sync || !token) {
      setNotice("Templates updated in preview. Sign in to sync them for scheduled sends.");
      return;
    }
    setBusy("templates");
    try {
      const res = await sync.getApi().saveRatingMailTemplates(token, parsed.data);
      setTemplates(res.templates);
      setOverview((current) => ({
        ...current,
        templates: res.templates,
        templatesCustomized: res.templatesCustomized,
      }));
      setNotice("Cold, Warm, and Hot Gmail templates saved.");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not save email templates.");
    } finally {
      setBusy(null);
    }
  }

  async function handleResetTemplates() {
    clearFeedback();
    setConfirmResetTemplates(false);
    const defaults = cloneDefaultRatingMailTemplates();
    if (!user || !sync || !token) {
      setTemplates(defaults);
      setNotice("Templates reset to defaults.");
      return;
    }
    setBusy("templates");
    try {
      const res = await sync.getApi().resetRatingMailTemplates(token);
      setTemplates(res.templates);
      setOverview((current) => ({
        ...current,
        templates: res.templates,
        templatesCustomized: false,
      }));
      setNotice("Templates reset to defaults.");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not reset templates.");
    } finally {
      setBusy(null);
    }
  }

  async function handleConfirmPreview() {
    clearFeedback();
    if (!user || !sync || !token) {
      setSettings((current) => ({ ...current, previewConfirmedAt: new Date().toISOString() }));
      setNotice("Preview confirmed locally. Sign in to enable scheduled Gmail sends.");
      return;
    }
    setBusy("confirm");
    try {
      const saved = await sync.getApi().confirmMailPreview(token);
      setSettings(saved);
      setOverview((current) => ({ ...current, settings: saved }));
      setNotice("Preview confirmed. You can now enable scheduled sends and queue leads.");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not confirm preview.");
    } finally {
      setBusy(null);
    }
  }

  async function handleEnqueueRated() {
    if (!user || !sync || !token) return;
    clearFeedback();
    setBusy("enqueue");
    try {
      const res = await sync.getApi().enqueueScheduledMail(token, {});
      await refreshOverview(token);
      setNotice(
        `Queued ${res.queued.length} ${res.queued.length === 1 ? "email" : "emails"}${res.skipped.length ? `, skipped ${res.skipped.length}` : ""}.`,
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not queue rated leads.");
    } finally {
      setBusy(null);
    }
  }

  async function handleProcessNow() {
    if (!user || !sync || !token) return;
    clearFeedback();
    setBusy("process");
    try {
      const res = await sync.getApi().processMailQueueNow(token);
      await refreshOverview(token);
      if (res.tokenRevoked > 0) {
        setError("Gmail access was revoked. Reconnect Gmail above or use Outlook mailto fallback.");
      } else if (res.quotaHit > 0) {
        setError("Gmail quota limit reached. Remaining emails stay queued with retry backoff.");
      } else {
        setNotice(
          `Processed queue: ${res.sent} sent, ${res.retried} retrying, ${res.suppressed} suppressed, ${res.stoppedOnReply} stopped on reply, ${res.failed} failed.`,
        );
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not process send queue.");
    } finally {
      setBusy(null);
    }
  }

  async function handleQueueAction(id: string, action: "cancel" | "retry" | "replied") {
    if (!user || !sync || !token) return;
    clearFeedback();
    setBusy(`item-${id}`);
    try {
      if (action === "cancel") await sync.getApi().cancelMailQueueItem(token, id);
      else if (action === "retry") await sync.getApi().retryMailQueueItem(token, id);
      else await sync.getApi().markMailQueueItemReplied(token, id);
      await refreshOverview(token);
      setNotice(
        action === "replied"
          ? "Marked replied. Remaining emails to this lead are stopped."
          : action === "retry"
            ? "Email returned to the send queue."
            : "Email cancelled.",
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not update queue item.");
    } finally {
      setBusy(null);
    }
  }

  async function handleAddSuppression() {
    setSuppError("");
    const parsed = mailSuppressionAddSchema.safeParse({
      email: suppEmail,
      reason: suppReason,
      source: "manual",
    });
    if (!parsed.success) {
      setSuppError(parsed.error.issues[0]?.message ?? "Enter a valid email address.");
      return;
    }
    if (!user || !sync || !token) {
      setSuppError("Sign in to manage your account suppression list.");
      return;
    }
    setBusy("supp-add");
    try {
      await sync.getApi().addMailSuppression(token, parsed.data);
      setSuppEmail("");
      await refreshOverview(token);
      setNotice(`Added ${parsed.data.email} to suppression list.`);
    } catch (err) {
      setSuppError(err instanceof ApiError ? err.message : "Could not add email to suppression list.");
    } finally {
      setBusy(null);
    }
  }

  async function handleRemoveSuppression(email: string) {
    if (!user || !sync || !token) return;
    setSuppError("");
    setBusy(`supp-del-${email}`);
    try {
      await sync.getApi().removeMailSuppression(token, email);
      await refreshOverview(token);
      setNotice(`Removed ${email} from suppression list.`);
    } catch (err) {
      setSuppError(err instanceof ApiError ? err.message : "Could not remove email.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div
      className="space-y-5"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          setConfirmDisconnect(false);
          setConfirmResetTemplates(false);
        }
      }}
    >
      {error && (
        <div role="alert" className="panel border-danger/40 bg-danger/10 text-[0.875rem] font-semibold text-danger">
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="panel border-success/40 bg-success/10 text-[0.875rem] font-semibold text-success">
          {notice}
        </div>
      )}

      {/* 1. Gmail Connection + Outlook mailto fallback */}
      <section className="panel space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2>Gmail scheduled mail</h2>
              <span
                className={`chip ${
                  isConnected
                    ? "border-success/40 bg-success/12 text-success"
                    : needsReconnect
                      ? "border-danger/45 bg-danger/12 text-danger"
                      : "border-hairline bg-panel-subtle text-muted"
                }`}
              >
                {loading
                  ? "Loading..."
                  : isConnected
                    ? "Connected"
                    : needsReconnect
                      ? "Reconnect needed"
                      : "Not connected"}
              </span>
            </div>
            <p className="text-[0.875rem] leading-relaxed text-body">
              Send scheduled follow-ups from your own Gmail using the <code className="font-mono text-[0.8125rem]">gmail.send</code>{" "}
              OAuth scope. Refresh tokens are encrypted at rest with AES-256-GCM.
            </p>
          </div>
        </div>

        {!user && (
          <div className="rounded-[18px] border border-hairline bg-panel-subtle px-4 py-3 text-[0.875rem] text-body">
            Sign in from Settings &rarr; General to connect Gmail and enable scheduled sending. You can
            preview templates and open drafts via Outlook or your default mail app right away.
          </div>
        )}

        {needsReconnect && (
          <div role="alert" className="rounded-[18px] border border-danger/40 bg-danger/10 px-4 py-3 text-[0.875rem] text-danger">
            <p className="font-bold">Gmail access needs reconnection</p>
            <p className="mt-0.5 text-body">
              {overview.connection.lastError ||
                "Your Google refresh token was revoked or expired. Reconnect to resume queued sends, or use Outlook mailto below."}
            </p>
          </div>
        )}

        {user && !overview.oauthConfigured && !loading && (
          <div className="rounded-[18px] border border-warning/40 bg-warning/10 px-4 py-3 text-[0.875rem] text-body">
            <p className="font-bold text-warning">Server OAuth setup pending</p>
            <p className="mt-0.5">
              Set <code className="font-mono text-[0.8125rem]">GOOGLE_CLIENT_SECRET</code> and{" "}
              <code className="font-mono text-[0.8125rem]">GMAIL_TOKEN_KEY</code> on the Worker to
              turn on live Gmail OAuth. Outlook mailto fallback works right now.
            </p>
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col justify-between gap-3 rounded-[18px] border border-hairline bg-panel-subtle p-4">
            <div className="space-y-1">
              <p className="text-[0.875rem] font-extrabold text-text">
                {isConnected && overview.connection.email ? overview.connection.email : "Connect Gmail account"}
              </p>
              <p className="text-[0.8125rem] text-muted">
                {isConnected
                  ? overview.connection.replyDetectionSupported
                    ? "Auto stop-on-reply enabled via Gmail thread checks."
                    : "gmail.send scope only. Use Mark replied or unsubscribe links to halt follow-ups."
                  : "Authorization code flow with offline refresh token encrypted at rest."}
              </p>
            </div>

            {isConnected ? (
              confirmDisconnect ? (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="btn btn-danger-solid min-h-10 px-3.5 text-xs"
                    disabled={busy === "disconnect"}
                    onClick={() => void handleDisconnectGmail()}
                  >
                    Disconnect &amp; pause
                  </button>
                  <button
                    type="button"
                    className="btn min-h-10 px-3.5 text-xs"
                    onClick={() => setConfirmDisconnect(false)}
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="btn btn-danger min-h-10 w-fit px-4 text-xs"
                  onClick={() => setConfirmDisconnect(true)}
                >
                  Disconnect Gmail
                </button>
              )
            ) : (
              <button
                type="button"
                className="btn btn-primary min-h-11 w-fit px-5 text-sm"
                disabled={!user || !overview.oauthConfigured || busy === "connect"}
                onClick={() => void handleConnectGmail()}
              >
                <Icon name="mail" className="size-4" strokeWidth={2.2} />
                {busy === "connect" ? "Opening Google..." : needsReconnect ? "Reconnect Gmail" : "Connect Gmail"}
              </button>
            )}
          </div>

          <div className="flex flex-col justify-between gap-3 rounded-[18px] border border-hairline bg-panel-subtle p-4">
            <div className="space-y-1">
              <p className="text-[0.875rem] font-extrabold text-text">Outlook &amp; mailto fallback</p>
              <p className="text-[0.8125rem] text-muted">
                Prefer Outlook, Apple Mail, or sending manually while Gmail is disconnected? Open any
                rendered rating draft directly with prefilled subject, body, and unsubscribe line.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <a
                href={previewDraft.outlookUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn min-h-10 px-3.5 text-xs"
              >
                <Icon name="externalLink" className="size-3.5" strokeWidth={2.2} />
                Outlook compose
              </a>
              <a href={previewDraft.mailtoUrl} className="btn min-h-10 px-3.5 text-xs">
                <Icon name="mail" className="size-3.5" strokeWidth={2.2} />
                Open mailto
              </a>
            </div>
          </div>
        </div>
      </section>

      {/* 2. Daily cap + Queue numerals */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-[1.2fr_1fr_1fr_1fr] sm:gap-3">
        <div className="stat-hero flex flex-col justify-between p-4">
          <span className="text-[0.6875rem] font-bold tracking-[0.04em] text-[#dfe4d5] uppercase">
            Sent today
          </span>
          <p className="numeral mt-2 text-[2.25rem] text-lime-frame sm:text-[2.75rem]">
            {overview.sentToday}
            <span className="text-[1.125rem] font-bold text-[#dfe4d5]">/{overview.dailyCap}</span>
          </p>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/15">
            <div className="h-full rounded-full bg-lime-frame transition-[width]" style={{ width: `${capPct}%` }} />
          </div>
        </div>
        <div className="panel flex flex-col justify-between p-4">
          <span className="text-[0.75rem] font-bold text-muted">Queued</span>
          <p className="numeral mt-2 text-[2rem] text-text sm:text-[2.5rem]">{queueCounts.pending}</p>
        </div>
        <div className="panel flex flex-col justify-between p-4">
          <span className="text-[0.75rem] font-bold text-muted">Retrying</span>
          <p className={`numeral mt-2 text-[2rem] sm:text-[2.5rem] ${queueCounts.retry > 0 ? "text-warning" : "text-text"}`}>
            {queueCounts.retry}
          </p>
        </div>
        <div className="panel flex flex-col justify-between p-4">
          <span className="text-[0.75rem] font-bold text-muted">Suppressed</span>
          <p className="numeral mt-2 text-[2rem] text-text sm:text-[2.5rem]">{overview.suppressionCount}</p>
        </div>
      </div>

      {/* 3. Schedule settings & links */}
      <section className="panel space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2>Schedule settings</h2>
            <p className="text-[0.875rem] text-muted">
              Choose sending days, time, timezone, daily cap, and links used in Cold/Warm/Hot emails.
            </p>
          </div>
          <label className="flex cursor-pointer items-center gap-2.5 rounded-full border border-hairline bg-panel-subtle px-3.5 py-2 text-[0.8125rem] font-bold text-text">
            <input
              type="checkbox"
              className="size-4 accent-accent"
              checked={settings.enabled}
              onChange={(event) => {
                clearFeedback();
                setSettings((current) => ({ ...current, enabled: event.target.checked }));
              }}
            />
            <span>Scheduled sends {settings.enabled ? "on" : "paused"}</span>
          </label>
        </div>

        {fieldErrors.enabled && (
          <p role="alert" className="text-[0.8125rem] font-semibold text-danger">
            {fieldErrors.enabled}
          </p>
        )}

        <div className="space-y-2">
          <p className="text-[0.8125rem] font-bold text-text">Sending days</p>
          <div className="flex flex-wrap gap-1.5">
            {WEEKDAY_OPTIONS.map((day) => {
              const active = settings.daysOfWeek.includes(day.value);
              return (
                <button
                  key={day.value}
                  type="button"
                  aria-pressed={active}
                  aria-label={day.label}
                  onClick={() => toggleDay(day.value)}
                  className={`min-h-10 min-w-12 cursor-pointer rounded-full border px-3 text-[0.8125rem] font-bold transition-colors ${
                    active
                      ? "border-accent bg-accent text-on-accent"
                      : "border-hairline bg-panel-subtle text-muted hover:text-text"
                  }`}
                >
                  {day.short}
                </button>
              );
            })}
          </div>
          {fieldErrors.daysOfWeek && (
            <p className="text-[0.8125rem] font-semibold text-danger">{fieldErrors.daysOfWeek}</p>
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <label className="label">
            Send time (24h)
            <input
              type="time"
              className="field mt-1.5 min-h-11"
              value={settings.sendTime}
              onChange={(event) => setSettings((c) => ({ ...c, sendTime: event.target.value }))}
            />
            {fieldErrors.sendTime && (
              <span className="mt-1 block text-xs font-semibold text-danger">{fieldErrors.sendTime}</span>
            )}
          </label>

          <label className="label">
            Timezone
            <select
              className="field mt-1.5 min-h-11"
              value={settings.timezone}
              onChange={(event) => setSettings((c) => ({ ...c, timezone: event.target.value }))}
            >
              {COMMON_TIMEZONES.map((tz) => (
                <option key={tz.value} value={tz.value}>
                  {tz.label}
                </option>
              ))}
            </select>
            {fieldErrors.timezone && (
              <span className="mt-1 block text-xs font-semibold text-danger">{fieldErrors.timezone}</span>
            )}
          </label>

          <label className="label">
            Daily cap (1 to 200)
            <input
              type="number"
              min={1}
              max={200}
              className="field mt-1.5 min-h-11 tabular-nums"
              value={settings.dailyCap}
              onChange={(event) =>
                setSettings((c) => ({ ...c, dailyCap: Number(event.target.value) || 0 }))
              }
            />
            {fieldErrors.dailyCap && (
              <span className="mt-1 block text-xs font-semibold text-danger">{fieldErrors.dailyCap}</span>
            )}
          </label>
        </div>

        <div className="space-y-2">
          <p className="text-[0.8125rem] font-bold text-text">Ratings included</p>
          <div className="flex flex-wrap gap-2">
            {MESSAGE_RATINGS.map((rating) => {
              const active = settings.ratings.includes(rating.id);
              return (
                <button
                  key={rating.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => toggleRating(rating.id)}
                  className={`chip min-h-9 cursor-pointer uppercase transition-opacity ${RATING_BADGE[rating.id]} ${
                    active ? "ring-2 ring-accent/45" : "opacity-55 hover:opacity-85"
                  }`}
                >
                  {active ? "✓ " : ""}
                  {rating.label}
                </button>
              );
            })}
          </div>
          {fieldErrors.ratings && (
            <p className="text-[0.8125rem] font-semibold text-danger">{fieldErrors.ratings}</p>
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <label className="label">
            Website link
            <input
              type="url"
              className="field mt-1.5 min-h-11"
              placeholder="https://yourcompany.com"
              value={settings.links.website}
              onChange={(event) =>
                setSettings((c) => ({ ...c, links: { ...c.links, website: event.target.value } }))
              }
            />
            {fieldErrors["links.website"] && (
              <span className="mt-1 block text-xs font-semibold text-danger">{fieldErrors["links.website"]}</span>
            )}
          </label>
          <label className="label">
            WhatsApp link
            <input
              type="url"
              className="field mt-1.5 min-h-11"
              placeholder="https://wa.me/919845012345"
              value={settings.links.whatsapp}
              onChange={(event) =>
                setSettings((c) => ({ ...c, links: { ...c.links, whatsapp: event.target.value } }))
              }
            />
            {fieldErrors["links.whatsapp"] && (
              <span className="mt-1 block text-xs font-semibold text-danger">{fieldErrors["links.whatsapp"]}</span>
            )}
          </label>
          <label className="label">
            Calendly link
            <input
              type="url"
              className="field mt-1.5 min-h-11"
              placeholder="https://calendly.com/you/15min"
              value={settings.links.calendly}
              onChange={(event) =>
                setSettings((c) => ({ ...c, links: { ...c.links, calendly: event.target.value } }))
              }
            />
            {fieldErrors["links.calendly"] && (
              <span className="mt-1 block text-xs font-semibold text-danger">{fieldErrors["links.calendly"]}</span>
            )}
          </label>
        </div>

        <label className="label">
          Unsubscribe line (appended to every outgoing email)
          <input
            type="text"
            className="field mt-1.5 min-h-11"
            maxLength={400}
            value={settings.unsubscribeText}
            onChange={(event) => setSettings((c) => ({ ...c, unsubscribeText: event.target.value }))}
          />
          {fieldErrors.unsubscribeText && (
            <span className="mt-1 block text-xs font-semibold text-danger">{fieldErrors.unsubscribeText}</span>
          )}
        </label>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            className="btn btn-primary min-h-11 px-5"
            disabled={busy === "settings"}
            onClick={() => void handleSaveSettings()}
          >
            <Icon name="check" className="size-4" strokeWidth={2.2} />
            {busy === "settings" ? "Saving..." : "Save schedule"}
          </button>
          <span className="text-[0.8125rem] text-muted">
            Worker cron runs every 15 minutes and respects your daily cap and timezone.
          </span>
        </div>
      </section>

      {/* 4. Rating-based templates + Preview before first send */}
      <div className="space-y-5">
        <section className="panel space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2>Rating templates</h2>
              <p className="text-[0.8125rem] text-muted">{RATING_SUMMARY[activeRating]}</p>
            </div>
            <div className="flex gap-1 rounded-full border border-hairline bg-input p-1">
              {MESSAGE_RATINGS.map((rating) => (
                <button
                  key={rating.id}
                  type="button"
                  aria-pressed={activeRating === rating.id}
                  onClick={() => {
                    setActiveRating(rating.id);
                    setPreviewRating(rating.id);
                  }}
                  className="min-h-9 cursor-pointer rounded-full px-3 text-xs font-bold text-muted transition-colors hover:text-text aria-pressed:bg-thumb aria-pressed:text-text aria-pressed:shadow-(--thumb-shadow)"
                >
                  {rating.label}
                </button>
              ))}
            </div>
          </div>

          <label className="label">
            Subject line
            <input
              type="text"
              className="field mt-1.5 min-h-11"
              maxLength={240}
              value={templates[activeRating].subject}
              onChange={(event) => updateTemplate("subject", event.target.value)}
            />
          </label>

            <label className="label">
              Email body
              <textarea
                ref={bodyRef}
                className="field mt-1.5 min-h-44 resize-y text-[0.875rem] leading-relaxed"
                maxLength={4000}
                value={templates[activeRating].body}
                onChange={(event) => updateTemplate("body", event.target.value)}
              />
            </label>

          <div className="flex flex-wrap gap-1.5">
            {MAIL_PLACEHOLDERS.map((placeholder) => (
              <button
                key={placeholder.token}
                type="button"
                onClick={() => insertPlaceholder(placeholder.token)}
                className="chip cursor-pointer border-hairline bg-panel-subtle font-mono text-[0.6875rem] font-bold text-text hover:border-accent-text hover:bg-accent-soft hover:text-accent-text"
              >
                + {placeholder.token}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn btn-primary flex-1"
              disabled={busy === "templates"}
              onClick={() => void handleSaveTemplates()}
            >
              <Icon name="check" className="size-4" strokeWidth={2.2} />
              {busy === "templates" ? "Saving..." : "Save templates"}
            </button>
            <button
              type="button"
              className="btn"
              disabled={busy === "templates"}
              onClick={() => setConfirmResetTemplates(true)}
            >
              Reset defaults
            </button>
          </div>

          {confirmResetTemplates && (
            <div className="fade flex flex-wrap items-center justify-between gap-2 rounded-[16px] border border-danger/35 bg-danger/10 px-3.5 py-2.5 text-sm">
              <p className="font-bold text-text">Reset Cold, Warm, and Hot templates?</p>
              <div className="flex gap-2">
                <button type="button" className="btn min-h-9 px-3 text-xs" onClick={() => setConfirmResetTemplates(false)}>
                  Cancel
                </button>
                <button type="button" className="btn btn-danger-solid min-h-9 px-3 text-xs" onClick={() => void handleResetTemplates()}>
                  Reset
                </button>
              </div>
            </div>
          )}
        </section>

        {/* Preview before first send */}
        <section className="panel space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h2>Preview before send</h2>
              {settings.previewConfirmedAt ? (
                <span className="chip border-success/40 bg-success/12 text-success">Confirmed</span>
              ) : (
                <span className="chip border-warning/45 bg-warning/12 text-warning">Required</span>
              )}
            </div>
            <select
              aria-label="Preview lead"
              className="field min-h-9 w-auto max-w-56 py-1 pr-9 text-xs font-semibold"
              value={previewLeadId}
              onChange={(event) => setPreviewLeadId(event.target.value)}
            >
              <option value="sample">Sample: Meera Nair</option>
              {leads.slice(0, 20).map((lead) => (
                <option key={lead.id} value={lead.id}>
                  {lead.name || lead.company || lead.email || "Saved lead"}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-3 rounded-[20px] border border-hairline bg-input p-4">
            <div className="space-y-1 border-b border-hairline pb-3 text-[0.8125rem]">
              <p className="text-muted">
                <span className="font-bold text-text">From:</span>{" "}
                {overview.connection.email ?? "Connect Gmail (or send via Outlook)"}
              </p>
              <p className="text-muted">
                <span className="font-bold text-text">To:</span> {previewDraft.leadName} ({previewDraft.toEmail})
              </p>
              <p className="text-text">
                <span className="font-bold text-muted">Subject:</span>{" "}
                <span className="font-bold">{previewDraft.subject}</span>
              </p>
            </div>
          <p className="text-[0.8125rem] leading-relaxed whitespace-pre-line text-body">
            {previewDraft.body}
          </p>
          </div>

          <div className="flex flex-col gap-2">
            <button
              type="button"
              className="btn btn-primary w-full"
              disabled={busy === "confirm"}
              onClick={() => void handleConfirmPreview()}
            >
              <Icon name="checkCircle" className="size-4.5" strokeWidth={2.2} />
              {settings.previewConfirmedAt ? "Re-confirm preview" : "Confirm preview & unlock sending"}
            </button>
            <div className="flex flex-wrap gap-2">
              <a
                href={previewDraft.outlookUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn min-h-10 flex-1 text-xs"
              >
                Outlook draft
              </a>
              <a href={previewDraft.mailtoUrl} className="btn min-h-10 flex-1 text-xs">
                Mailto fallback
              </a>
            </div>
          </div>
        </section>
      </div>

      {/* 5. Send queue with retry + stop on reply */}
      <section className="panel space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2>Send queue</h2>
            <p className="text-[0.875rem] text-muted">
              Retries transient errors and quota limits with backoff. Stops immediately on reply,
              unsubscribe, or bounce.
            </p>
          </div>
          {user && hasPaidAccess && (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="btn min-h-10 px-3.5 text-xs"
                disabled={busy === "enqueue" || !settings.previewConfirmedAt}
                onClick={() => void handleEnqueueRated()}
              >
                <Icon name="plus" className="size-3.5" strokeWidth={2.2} />
                {busy === "enqueue" ? "Queueing..." : `Queue rated (${ratedLeadCount})`}
              </button>
              <button
                type="button"
                className="btn btn-primary min-h-10 px-3.5 text-xs"
                disabled={busy === "process" || !isConnected || !settings.previewConfirmedAt}
                onClick={() => void handleProcessNow()}
              >
                <Icon name="rotateCw" className="size-3.5" strokeWidth={2.2} />
                {busy === "process" ? "Sending..." : "Send due now"}
              </button>
            </div>
          )}
        </div>

        {!hasPaidAccess && user && (
          <div className="rounded-[18px] border border-hairline bg-panel-subtle px-4 py-3 text-[0.875rem] text-body">
            Automated queueing and sending require a paid plan. You can still configure templates,
            preview drafts, and send manually via Outlook mailto.
          </div>
        )}

        {overview.queue.length === 0 ? (
          <div className="rounded-[18px] border border-dashed border-hairline px-4 py-8 text-center">
            <p className="text-[0.9375rem] font-bold text-text">Queue is empty</p>
            <p className="mt-1 text-[0.8125rem] text-muted">
              Confirm your preview above, then queue rated Hot, Warm, or Cold leads to schedule sends.
            </p>
          </div>
        ) : (
          <ul className="space-y-2.5">
            {overview.queue.map((item) => {
              const badge = formatQueueStatus(item.status);
              const mailtoHref = `mailto:${encodeURIComponent(item.toEmail).replace(/%40/g, "@")}?subject=${encodeURIComponent(item.subject)}&body=${encodeURIComponent(item.body)}`;
              return (
                <li
                  key={item.id}
                  className="flex flex-col gap-3 rounded-[18px] border border-hairline bg-panel-subtle p-3.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`chip uppercase ${RATING_BADGE[item.rating]}`}>{item.rating}</span>
                      <span className={`chip ${badge.tone}`}>{badge.label}</span>
                      <span className="truncate text-[0.875rem] font-bold text-text">
                        {item.leadName || item.toEmail}
                      </span>
                    </div>
                    <p className="truncate text-[0.8125rem] text-muted">
                      {item.toEmail} · {item.subject}
                    </p>
                    <p className="text-[0.75rem] text-muted tabular-nums">
                      Attempts {item.attempts}/{item.maxAttempts}
                      {item.lastError ? ` · ${item.lastError}` : ""}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <a href={mailtoHref} className="btn min-h-9 px-3 text-xs">
                      Mailto
                    </a>
                    {(item.status === "pending" || item.status === "retry" || item.status === "sent") && (
                      <button
                        type="button"
                        className="btn min-h-9 px-3 text-xs"
                        disabled={busy === `item-${item.id}`}
                        onClick={() => void handleQueueAction(item.id, "replied")}
                      >
                        Mark replied
                      </button>
                    )}
                    {(item.status === "failed" || item.status === "retry" || item.status === "stopped") &&
                      hasPaidAccess && (
                        <button
                          type="button"
                          className="btn min-h-9 px-3 text-xs"
                          disabled={busy === `item-${item.id}`}
                          onClick={() => void handleQueueAction(item.id, "retry")}
                        >
                          Retry
                        </button>
                      )}
                    {(item.status === "pending" || item.status === "retry" || item.status === "failed") && (
                      <button
                        type="button"
                        className="btn btn-danger min-h-9 px-3 text-xs"
                        disabled={busy === `item-${item.id}`}
                        onClick={() => void handleQueueAction(item.id, "cancel")}
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* 6. Suppression list */}
      <section className="panel space-y-4">
        <div className="space-y-1">
          <h2>Suppression list</h2>
          <p className="text-[0.875rem] text-muted">
            Addresses added here (manually, by unsubscribe link, reply, or hard bounce) are blocked
            before enqueue and again right before sending.
          </p>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            type="email"
            aria-label="Email address to suppress"
            className="field min-h-11 flex-1"
            placeholder="person@company.com"
            value={suppEmail}
            onChange={(event) => {
              setSuppEmail(event.target.value);
              setSuppError("");
            }}
          />
          <select
            aria-label="Suppression reason"
            className="field min-h-11 sm:w-40"
            value={suppReason}
            onChange={(event) => setSuppReason(event.target.value as MailSuppressionReason)}
          >
            {SUPPRESSION_REASONS.map((reason) => (
              <option key={reason.value} value={reason.value}>
                {reason.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn min-h-11 px-4 text-sm"
            disabled={busy === "supp-add"}
            onClick={() => void handleAddSuppression()}
          >
            Add
          </button>
        </div>
        {suppError && (
          <p role="alert" className="text-[0.8125rem] font-semibold text-danger">
            {suppError}
          </p>
        )}

        {overview.suppressionList.length === 0 ? (
          <p className="text-[0.8125rem] text-muted">No suppressed addresses yet.</p>
        ) : (
          <ul className="divide-y divide-hairline rounded-[18px] border border-hairline bg-panel-subtle">
            {overview.suppressionList.map((entry) => (
              <li key={entry.email} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="truncate text-[0.875rem] font-semibold text-text">{entry.email}</span>
                  <span className="chip border-hairline bg-pill text-muted">
                    {formatSuppressionReason(entry.reason)}
                  </span>
                </div>
                <button
                  type="button"
                  className="btn btn-quiet min-h-9 px-3 text-xs"
                  disabled={busy === `supp-del-${entry.email}`}
                  onClick={() => void handleRemoveSuppression(entry.email)}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
