import type { IsoDateTime, MessageTemplate } from "./index";
import type { MessageRating } from "./messages";

export type GmailConnectionState = "disconnected" | "connected" | "revoked" | "error";

export interface GmailConnectionStatus {
  status: GmailConnectionState;
  email: string | null;
  scope: string | null;
  connectedAt: IsoDateTime | null;
  lastError: string | null;
  lastErrorCode: string | null;
  lastReplyCheckAt: IsoDateTime | null;
  needsReconnect: boolean;
  /** True only when the granted scope allows automated Gmail thread reply checks. */
  replyDetectionSupported: boolean;
}

export interface MailSenderLinks {
  website: string;
  whatsapp: string;
  calendly: string;
}

export type RatingMailTemplates = Record<MessageRating, MessageTemplate>;

export interface MailScheduleSettings {
  enabled: boolean;
  /** 0 = Sunday .. 6 = Saturday */
  daysOfWeek: number[];
  /** 24-hour local HH:MM */
  sendTime: string;
  /** IANA timezone name, e.g. "Asia/Kolkata" or "UTC". */
  timezone: string;
  /** Maximum automated Gmail sends per local calendar day (1..200). */
  dailyCap: number;
  /** Which lead ratings are eligible for scheduled mail. */
  ratings: MessageRating[];
  /** Set once the user explicitly confirms the rendered preview before first send. */
  previewConfirmedAt: IsoDateTime | null;
  /** Polite unsubscribe line appended to every outgoing scheduled email. */
  unsubscribeText: string;
  links: MailSenderLinks;
}

export type MailQueueStatus =
  | "pending"
  | "sending"
  | "sent"
  | "retry"
  | "failed"
  | "stopped"
  | "suppressed";

export interface MailQueueItem {
  id: string;
  leadId: string | null;
  leadName: string;
  toEmail: string;
  rating: MessageRating;
  subject: string;
  body: string;
  status: MailQueueStatus;
  attempts: number;
  maxAttempts: number;
  scheduledFor: IsoDateTime;
  nextAttemptAt: IsoDateTime;
  sentAt: IsoDateTime | null;
  lastError: string | null;
  lastErrorCode: string | null;
  gmailMessageId: string | null;
  gmailThreadId: string | null;
  repliedAt: IsoDateTime | null;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
}

export type MailSuppressionReason = "unsubscribe" | "bounce" | "manual" | "reply";

export interface MailSuppressionEntry {
  email: string;
  reason: MailSuppressionReason;
  source: string;
  createdAt: IsoDateTime;
}

export interface MailOverview {
  /** True when the Worker has Google OAuth client secret and token encryption key configured. */
  oauthConfigured: boolean;
  connection: GmailConnectionStatus;
  settings: MailScheduleSettings;
  templates: RatingMailTemplates;
  templatesCustomized: boolean;
  sentToday: number;
  dailyCap: number;
  queue: MailQueueItem[];
  suppressionCount: number;
  suppressionList: MailSuppressionEntry[];
}

export interface MailPreviewResult {
  rating: MessageRating;
  leadId: string | null;
  toEmail: string;
  leadName: string;
  fromEmail: string | null;
  subject: string;
  body: string;
  unsubscribeLine: string;
  mailtoUrl: string;
  outlookUrl: string;
}

export interface MailEnqueueResult {
  queued: MailQueueItem[];
  skipped: Array<{ leadId: string; reason: string }>;
}

export interface MailProcessResult {
  usersChecked: number;
  sent: number;
  retried: number;
  failed: number;
  suppressed: number;
  stoppedOnReply: number;
  skippedDailyCap: number;
  skippedSchedule: number;
  skippedUnconfirmed: number;
  tokenRevoked: number;
  quotaHit: number;
}

export const GMAIL_SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send";
export const GMAIL_READONLY_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";

export const DEFAULT_UNSUBSCRIBE_TEXT =
  "Prefer not to receive follow-ups from me? Reply 'unsubscribe' or use the link below.";

export const WEEKDAY_OPTIONS: ReadonlyArray<{ value: number; short: string; label: string }> = [
  { value: 1, short: "Mon", label: "Monday" },
  { value: 2, short: "Tue", label: "Tuesday" },
  { value: 3, short: "Wed", label: "Wednesday" },
  { value: 4, short: "Thu", label: "Thursday" },
  { value: 5, short: "Fri", label: "Friday" },
  { value: 6, short: "Sat", label: "Saturday" },
  { value: 0, short: "Sun", label: "Sunday" },
];

export const COMMON_TIMEZONES: ReadonlyArray<{ value: string; label: string }> = [
  { value: "Asia/Kolkata", label: "India (IST)" },
  { value: "UTC", label: "UTC" },
  { value: "America/New_York", label: "US Eastern (ET)" },
  { value: "America/Chicago", label: "US Central (CT)" },
  { value: "America/Los_Angeles", label: "US Pacific (PT)" },
  { value: "Europe/London", label: "London (UK)" },
  { value: "Europe/Berlin", label: "Central Europe (CET)" },
  { value: "Asia/Dubai", label: "Dubai (GST)" },
  { value: "Asia/Singapore", label: "Singapore (SGT)" },
  { value: "Australia/Sydney", label: "Sydney (AET)" },
];

export const MAIL_PLACEHOLDERS: ReadonlyArray<{ token: string; label: string }> = [
  { token: "{{first_name}}", label: "First name" },
  { token: "{{name}}", label: "Full name" },
  { token: "{{company}}", label: "Company" },
  { token: "{{event}}", label: "Event" },
  { token: "{{pitch}}", label: "AI pitch" },
  { token: "{{score}}", label: "Score" },
  { token: "{{sender_name}}", label: "Your name" },
  { token: "{{sender_company}}", label: "Your company" },
  { token: "{{website_link}}", label: "Website" },
  { token: "{{whatsapp_link}}", label: "WhatsApp" },
  { token: "{{calendly_link}}", label: "Calendly" },
];

/** Default rating-based templates following LeadLens Roadmap #6. No em-dashes. */
export const DEFAULT_RATING_MAIL_TEMPLATES: RatingMailTemplates = {
  cold: {
    subject: "Good meeting you at {{event}}, {{first_name}}",
    body: [
      "Hi {{first_name}},",
      "",
      "Thanks for taking a moment to connect at {{event}}. Keeping this short so I do not crowd your inbox.",
      "",
      "If priorities shift at {{company}} later this quarter, here are a few easy ways to stay in touch:",
      "{{website_link}}",
      "{{whatsapp_link}}",
      "{{calendly_link}}",
      "",
      "Wishing you a great week ahead.",
      "",
      "Best,",
      "{{sender_name}}",
      "{{sender_company}}",
    ].join("\n"),
  },
  warm: {
    subject: "Following up from {{event}}, {{first_name}}",
    body: [
      "Hi {{first_name}},",
      "",
      "It was great learning more about what {{company}} is building at {{event}}.",
      "",
      "{{pitch}}",
      "",
      "Happy to send over a concise overview tailored to your team or jump on a quick intro call whenever it suits you.",
      "{{calendly_link}}",
      "",
      "Best,",
      "{{sender_name}}",
      "{{sender_company}}",
    ].join("\n"),
  },
  hot: {
    subject: "Quick 15-min call next steps for {{company}}?",
    body: [
      "Hi {{first_name}},",
      "",
      "Really enjoyed our conversation at {{event}}. Based on what {{company}} needs right now, I think we can help right away.",
      "",
      "{{pitch}}",
      "",
      "Can we lock in 15 minutes this week to walk through the specifics? Grab a slot here or reply with two times that work:",
      "{{calendly_link}}",
      "{{whatsapp_link}}",
      "",
      "Looking forward to speaking soon.",
      "",
      "Best,",
      "{{sender_name}}",
      "{{sender_company}}",
    ].join("\n"),
  },
};

export const DEFAULT_MAIL_SCHEDULE_SETTINGS: MailScheduleSettings = {
  enabled: false,
  daysOfWeek: [1, 2, 3, 4, 5],
  sendTime: "09:30",
  timezone: "Asia/Kolkata",
  dailyCap: 30,
  ratings: ["hot", "warm", "cold"],
  previewConfirmedAt: null,
  unsubscribeText: DEFAULT_UNSUBSCRIBE_TEXT,
  links: {
    website: "",
    whatsapp: "",
    calendly: "",
  },
};

export function cloneDefaultRatingMailTemplates(): RatingMailTemplates {
  return {
    hot: { ...DEFAULT_RATING_MAIL_TEMPLATES.hot },
    warm: { ...DEFAULT_RATING_MAIL_TEMPLATES.warm },
    cold: { ...DEFAULT_RATING_MAIL_TEMPLATES.cold },
  };
}

export interface RatingMailVars {
  first_name?: string;
  name?: string;
  company?: string;
  event?: string;
  sender_name?: string;
  sender_company?: string;
  pitch?: string;
  score?: string | number | null;
}

export function formatLinkLine(label: string, url: string): string {
  const clean = url.trim();
  return clean ? `${label}: ${clean}` : "";
}

/**
 * Ensures an outgoing email body ends cleanly with the unsubscribe line and optional link.
 * Avoids duplicating if already appended.
 */
export function appendUnsubscribeLine(
  body: string,
  unsubscribeText: string,
  unsubscribeUrl?: string | null,
): string {
  const text = unsubscribeText.trim() || DEFAULT_UNSUBSCRIBE_TEXT;
  const trimmed = body.trim();
  const url = unsubscribeUrl?.trim() ?? "";
  const footer = url ? `${text}\n${url}` : text;
  if (trimmed.includes(text) && (!url || trimmed.includes(url))) return trimmed;
  if (trimmed.includes(text) && url) return `${trimmed}\n${url}`;
  return `${trimmed}\n\n--\n${footer}`;
}

export function renderRatingMailDraft(
  template: MessageTemplate,
  vars: RatingMailVars,
  links: MailSenderLinks,
  unsubscribeText: string,
  unsubscribeUrl?: string | null,
): { subject: string; body: string; unsubscribeLine: string } {
  const values: Record<string, string> = {
    first_name: (vars.first_name ?? "").trim() || "there",
    name: (vars.name ?? "").trim() || (vars.first_name ?? "").trim() || "there",
    company: (vars.company ?? "").trim() || "your team",
    event: (vars.event ?? "").trim() || "our recent chat",
    sender_name: (vars.sender_name ?? "").trim() || "Best regards",
    sender_company: (vars.sender_company ?? "").trim(),
    pitch: (vars.pitch ?? "").trim(),
    score: vars.score !== null && vars.score !== undefined ? String(vars.score) : "",
    website_link: formatLinkLine("Website", links.website),
    whatsapp_link: formatLinkLine("WhatsApp", links.whatsapp),
    calendly_link: formatLinkLine("Book a time", links.calendly),
  };

  const replace = (text: string) =>
    text
      .replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (match, key: string) => {
        const lower = key.toLowerCase();
        return lower in values ? values[lower]! : match;
      })
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .replace(/[ \t]{2,}/g, " ")
      .trim();

  const subject = replace(template.subject).replace(/[\r\n]+/g, " ").trim();
  const baseBody = replace(template.body);
  const cleanUnsubscribe = unsubscribeText.trim() || DEFAULT_UNSUBSCRIBE_TEXT;
  const unsubscribeLine = unsubscribeUrl?.trim()
    ? `${cleanUnsubscribe}\n${unsubscribeUrl.trim()}`
    : cleanUnsubscribe;
  const body = appendUnsubscribeLine(baseBody, cleanUnsubscribe, unsubscribeUrl);
  return { subject, body, unsubscribeLine };
}

/** Validates an IANA timezone name cleanly across Node, Workers, and browsers. */
export function isValidTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** True when a granted OAuth scope string includes a given scope token. */
export function hasOAuthScope(scopeString: string | null | undefined, requiredScope: string): boolean {
  if (!scopeString) return false;
  return scopeString.split(/\s+/).includes(requiredScope);
}
