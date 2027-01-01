import type { Lead, LeadEvent } from "@leadlens/shared";
import {
  cloneDefaultRatingMailTemplates,
  DEFAULT_MAIL_SCHEDULE_SETTINGS,
  renderRatingMailDraft,
  type MailOverview,
  type MailScheduleSettings,
  type RatingMailTemplates,
} from "@leadlens/shared/mail";
import type { MessageRating } from "@leadlens/shared/messages";
import { buildEmailUrl } from "./email-client";
import { greetingName } from "./lead-actions";

export const GMAIL_OAUTH_STATE_KEY = "leadlens.gmailOAuthState.v1";

export const SAMPLE_MAIL_LEAD = {
  leadId: null as string | null,
  leadName: "Meera Nair",
  toEmail: "meera@northlinetextiles.example",
  company: "Northline Textiles",
  eventName: "TexExpo Bengaluru",
  pitch: "We can share our Q1 pilot benchmarks tailored to your team.",
  score: 86 as number | null,
};

/** Safe local default overview when signed out or before the API responds. */
export function emptyMailOverview(): MailOverview {
  return {
    oauthConfigured: false,
    connection: {
      status: "disconnected",
      email: null,
      scope: null,
      connectedAt: null,
      lastError: null,
      lastErrorCode: null,
      lastReplyCheckAt: null,
      needsReconnect: false,
      replyDetectionSupported: false,
    },
    settings: {
      ...DEFAULT_MAIL_SCHEDULE_SETTINGS,
      daysOfWeek: [...DEFAULT_MAIL_SCHEDULE_SETTINGS.daysOfWeek],
      ratings: [...DEFAULT_MAIL_SCHEDULE_SETTINGS.ratings],
      links: { ...DEFAULT_MAIL_SCHEDULE_SETTINGS.links },
    },
    templates: cloneDefaultRatingMailTemplates(),
    templatesCustomized: false,
    sentToday: 0,
    dailyCap: DEFAULT_MAIL_SCHEDULE_SETTINGS.dailyCap,
    queue: [],
    suppressionCount: 0,
    suppressionList: [],
  };
}

/** Builds an instant client-side preview plus Outlook web + mailto fallback links. */
export function buildLocalMailPreview(input: {
  lead: Lead | null;
  events: readonly LeadEvent[];
  rating: MessageRating;
  settings: MailScheduleSettings;
  templates: RatingMailTemplates;
  senderName?: string;
  senderCompany?: string;
}) {
  const { lead, events, rating, settings, templates } = input;
  const event = lead ? events.find((e) => e.id === lead.eventId) : null;
  const name = lead ? lead.name || lead.company || "there" : SAMPLE_MAIL_LEAD.leadName;
  const toEmail = lead ? lead.email.trim() || "recipient@example.com" : SAMPLE_MAIL_LEAD.toEmail;
  const company = lead ? lead.company : SAMPLE_MAIL_LEAD.company;
  const eventName = lead ? event?.name ?? "" : SAMPLE_MAIL_LEAD.eventName;
  const pitch = lead ? lead.scorePitch ?? "" : SAMPLE_MAIL_LEAD.pitch;
  const score = lead ? lead.scorePoints ?? null : SAMPLE_MAIL_LEAD.score;

  const effectiveLinks =
    !lead &&
    !settings.links.website.trim() &&
    !settings.links.whatsapp.trim() &&
    !settings.links.calendly.trim()
      ? {
          website: "https://yourcompany.example",
          whatsapp: "https://wa.me/919845012345",
          calendly: "https://calendly.com/you/15min",
        }
      : settings.links;

  const rendered = renderRatingMailDraft(
    templates[rating],
    {
      first_name: greetingName(name),
      name,
      company,
      event: eventName,
      sender_name: input.senderName || "Your Name",
      sender_company: input.senderCompany || "",
      pitch,
      score,
    },
    effectiveLinks,
    settings.unsubscribeText,
  );

  const mailtoUrl =
    buildEmailUrl("mailto", { to: toEmail, subject: rendered.subject, body: rendered.body }) ?? "";
  const outlookUrl =
    buildEmailUrl("outlook", { to: toEmail, subject: rendered.subject, body: rendered.body }) ?? "";

  return {
    rating,
    leadId: lead?.id ?? null,
    leadName: name,
    toEmail,
    subject: rendered.subject,
    body: rendered.body,
    unsubscribeLine: rendered.unsubscribeLine,
    mailtoUrl,
    outlookUrl,
  };
}

export interface GmailOAuthReturn {
  code: string;
  state: string;
  error?: string;
}

/** Reads Google OAuth callback params from `location.search` when returning to the app. */
export function readGmailOAuthReturn(search: string, savedState: string | null): GmailOAuthReturn | null {
  const params = new URLSearchParams(search);
  const error = params.get("error");
  const code = params.get("code");
  const state = params.get("state") ?? "";
  if (!state) return null;
  if (!savedState || state !== savedState) return null;
  if (error) return { code: "", state, error };
  if (!code) return null;
  return { code, state };
}

/** Stable OAuth redirect URI (origin + pathname, no hash or query params). */
export function currentOAuthRedirectUri(): string {
  return `${window.location.origin}${window.location.pathname}`;
}

export function formatQueueStatus(status: MailOverview["queue"][number]["status"]): {
  label: string;
  tone: string;
} {
  switch (status) {
    case "sent":
      return { label: "Sent", tone: "border-success/40 bg-success/12 text-success" };
    case "pending":
      return { label: "Queued", tone: "border-hairline bg-panel-subtle text-text" };
    case "sending":
      return { label: "Sending", tone: "border-accent-text/45 bg-accent-soft text-accent-text" };
    case "retry":
      return { label: "Retrying", tone: "border-warning/45 bg-warning/12 text-warning" };
    case "stopped":
      return { label: "Stopped", tone: "border-border bg-pill text-muted" };
    case "suppressed":
      return { label: "Suppressed", tone: "border-border bg-pill text-muted" };
    case "failed":
      return { label: "Failed", tone: "border-danger/45 bg-danger/12 text-danger" };
  }
}

export function formatSuppressionReason(reason: MailOverview["suppressionList"][number]["reason"]): string {
  switch (reason) {
    case "unsubscribe":
      return "Unsubscribed";
    case "bounce":
      return "Bounced";
    case "reply":
      return "Replied";
    case "manual":
      return "Manual";
  }
}

export function isValidLocalRedirect(origin: string): boolean {
  return /^https:\/\/[^/]/.test(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
}
