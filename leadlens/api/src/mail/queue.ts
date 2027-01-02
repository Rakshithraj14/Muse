import type { User } from "@leadlens/shared";
import {
  cloneDefaultRatingMailTemplates,
  DEFAULT_MAIL_SCHEDULE_SETTINGS,
  DEFAULT_UNSUBSCRIBE_TEXT,
  GMAIL_READONLY_SCOPE,
  hasOAuthScope,
  renderRatingMailDraft,
  type GmailConnectionStatus,
  type MailEnqueueResult,
  type MailOverview,
  type MailPreviewResult,
  type MailProcessResult,
  type MailQueueItem,
  type MailScheduleSettings,
  type MailSuppressionEntry,
  type MailSuppressionReason,
  type RatingMailTemplates,
} from "@leadlens/shared/mail";
import type { MessageRating } from "@leadlens/shared/messages";
import { mailScheduleSettingsSchema, ratingMailTemplatesSchema } from "@leadlens/shared/schemas";
import { planAt, teamRuns } from "../billing/entitlement";
import { findProfile } from "../ai/company-profile";
import { HttpError } from "../http";
import type { Env } from "../router";
import { decryptRefreshToken, encryptRefreshToken, isUnboundToken, randomUrlToken } from "./crypto";
import {
  buildGmailAuthUrl,
  detectThreadReply,
  exchangeGmailCode,
  GmailApiError,
  isGmailOAuthConfigured,
  refreshGmailAccessToken,
  revokeGmailToken,
  sendViaGmailApi,
  type GmailSendResult,
} from "./gmail-oauth";
import { isWithinScheduleWindow, localDayKey, nextScheduledAt, retryBackoffMs } from "./scheduler";

/** Far longer than one run can take, so that no mail still being sent is taken for a lost one. */
export const INTERRUPTED_AFTER_MS = 60 * 60 * 1000;

/**
 * Another email of this user with the same address and text as the row of mail_queue that is updated, for
 * any lead. The token is the only part of two such emails that always differs.
 */
const SAME_EMAIL = `SELECT 1 FROM mail_queue o
  WHERE o.user_id = mail_queue.user_id AND o.id <> mail_queue.id
    AND lower(o.to_email) = lower(mail_queue.to_email) AND o.subject = mail_queue.subject
    AND replace(o.body, o.unsubscribe_token, '') = replace(mail_queue.body, mail_queue.unsubscribe_token, '')`;

interface ConnectionRow {
  user_id: string;
  gmail_email: string;
  scope: string;
  encrypted_refresh_token: string;
  status: "connected" | "revoked" | "error";
  last_error: string | null;
  last_error_code: string | null;
  connected_at: string;
  updated_at: string;
  last_reply_check_at: string | null;
}

interface SettingsRow {
  user_id: string;
  enabled: number;
  days_of_week_json: string;
  send_time: string;
  timezone: string;
  daily_cap: number;
  ratings_json: string;
  preview_confirmed_at: string | null;
  unsubscribe_text: string;
  links_json: string;
  templates_json: string;
  updated_at: string;
}

interface QueueRow {
  user_id: string;
  id: string;
  lead_id: string | null;
  lead_name: string;
  to_email: string;
  rating: MessageRating;
  subject: string;
  body: string;
  unsubscribe_token: string;
  status: MailQueueItem["status"];
  attempts: number;
  max_attempts: number;
  scheduled_for: string;
  next_attempt_at: string;
  sent_at: string | null;
  sent_day: string | null;
  last_error: string | null;
  last_error_code: string | null;
  gmail_message_id: string | null;
  gmail_thread_id: string | null;
  replied_at: string | null;
  created_at: string;
  updated_at: string;
}

interface SuppressionRow {
  email: string;
  reason: MailSuppressionReason;
  source: string;
  created_at: string;
}

function toConnectionStatus(row: ConnectionRow | null): GmailConnectionStatus {
  if (!row) {
    return {
      status: "disconnected",
      email: null,
      scope: null,
      connectedAt: null,
      lastError: null,
      lastErrorCode: null,
      lastReplyCheckAt: null,
      needsReconnect: false,
      replyDetectionSupported: false,
    };
  }
  return {
    status: row.status,
    email: row.gmail_email,
    scope: row.scope,
    connectedAt: row.connected_at,
    lastError: row.last_error,
    lastErrorCode: row.last_error_code,
    lastReplyCheckAt: row.last_reply_check_at,
    needsReconnect: row.status !== "connected",
    replyDetectionSupported: hasOAuthScope(row.scope, GMAIL_READONLY_SCOPE),
  };
}

function parseJsonSafe<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function loadSettingsAndTemplates(row: SettingsRow | null): {
  settings: MailScheduleSettings;
  templates: RatingMailTemplates;
  templatesCustomized: boolean;
} {
  if (!row) {
    return {
      settings: {
        ...DEFAULT_MAIL_SCHEDULE_SETTINGS,
        daysOfWeek: [...DEFAULT_MAIL_SCHEDULE_SETTINGS.daysOfWeek],
        ratings: [...DEFAULT_MAIL_SCHEDULE_SETTINGS.ratings],
        links: { ...DEFAULT_MAIL_SCHEDULE_SETTINGS.links },
      },
      templates: cloneDefaultRatingMailTemplates(),
      templatesCustomized: false,
    };
  }

  const candidateSettings = {
    enabled: row.enabled === 1,
    daysOfWeek: parseJsonSafe<number[]>(row.days_of_week_json, DEFAULT_MAIL_SCHEDULE_SETTINGS.daysOfWeek),
    sendTime: row.send_time,
    timezone: row.timezone,
    dailyCap: row.daily_cap,
    ratings: parseJsonSafe<MessageRating[]>(row.ratings_json, DEFAULT_MAIL_SCHEDULE_SETTINGS.ratings),
    previewConfirmedAt: row.preview_confirmed_at,
    unsubscribeText: row.unsubscribe_text || DEFAULT_UNSUBSCRIBE_TEXT,
    links: parseJsonSafe(row.links_json, DEFAULT_MAIL_SCHEDULE_SETTINGS.links),
  };
  const parsedSettings = mailScheduleSettingsSchema.safeParse(candidateSettings);
  const settings = parsedSettings.success
    ? parsedSettings.data
    : { ...DEFAULT_MAIL_SCHEDULE_SETTINGS, links: { ...DEFAULT_MAIL_SCHEDULE_SETTINGS.links } };

  const rawTemplates = parseJsonSafe<unknown>(row.templates_json, null);
  const parsedTemplates = ratingMailTemplatesSchema.safeParse(rawTemplates);
  if (parsedTemplates.success) {
    const defaults = cloneDefaultRatingMailTemplates();
    const customized =
      JSON.stringify(parsedTemplates.data) !== JSON.stringify(defaults);
    return { settings, templates: parsedTemplates.data, templatesCustomized: customized };
  }
  return {
    settings,
    templates: cloneDefaultRatingMailTemplates(),
    templatesCustomized: false,
  };
}

function toQueueItem(row: QueueRow): MailQueueItem {
  return {
    id: row.id,
    leadId: row.lead_id,
    leadName: row.lead_name,
    toEmail: row.to_email,
    rating: row.rating,
    subject: row.subject,
    body: row.body,
    status: row.status,
    attempts: row.attempts,
    maxAttempts: row.max_attempts,
    scheduledFor: row.scheduled_for,
    nextAttemptAt: row.next_attempt_at,
    sentAt: row.sent_at,
    lastError: row.last_error,
    lastErrorCode: row.last_error_code,
    gmailMessageId: row.gmail_message_id,
    gmailThreadId: row.gmail_thread_id,
    repliedAt: row.replied_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toSuppressionEntry(row: SuppressionRow): MailSuppressionEntry {
  return {
    email: row.email,
    reason: row.reason,
    source: row.source,
    createdAt: row.created_at,
  };
}

function encodeParam(value: string): string {
  return encodeURIComponent(value.replace(/\r\n?/g, "\n"));
}

function buildMailtoUrl(to: string, subject: string, body: string): string {
  const safeTo = encodeURIComponent(to.trim()).replace(/%40/g, "@");
  return `mailto:${safeTo}?subject=${encodeParam(subject)}&body=${encodeParam(body)}`;
}

function buildOutlookUrl(to: string, subject: string, body: string): string {
  return `https://outlook.office.com/mail/deeplink/compose?to=${encodeParam(to.trim())}&subject=${encodeParam(subject)}&body=${encodeParam(body)}`;
}

function unsubscribeUrlFor(env: Env, token: string): string | null {
  const base = env.API_PUBLIC_URL?.trim().replace(/\/+$/, "");
  if (!base) return null;
  return `${base}/mail/unsubscribe/${encodeURIComponent(token)}`;
}

/**
 * One plain address. A list such as "a@x.com, b@x.com" would reach several people as one email of the
 * daily cap, and when one of them unsubscribes, the address on its own would not be suppressed.
 */
function isSingleAddress(email: string): boolean {
  return /^[^\s@,;<>]+@[^\s@,;<>]+$/.test(email);
}

function firstNameOf(name: string): string {
  return name.trim().split(/\s+/)[0] ?? "";
}

function mapGmailError(error: GmailApiError): HttpError {
  if (error.kind === "not_configured") return new HttpError(503, "gmail_not_configured", error.message);
  if (error.kind === "token_revoked") return new HttpError(401, "gmail_token_revoked", error.message);
  if (error.kind === "quota_exceeded") return new HttpError(429, "gmail_quota_exceeded", error.message);
  if (error.kind === "bounce") return new HttpError(422, "gmail_bounce", error.message);
  if (error.kind === "missing_scope" || error.kind === "missing_refresh_token" || error.kind === "invalid_code") {
    return new HttpError(422, error.kind, error.message);
  }
  return new HttpError(503, "gmail_unavailable", error.message);
}

export async function getMailOverview(env: Env, user: User): Promise<MailOverview> {
  const now = new Date();
  const [connRow, settingsRow, queueRes, suppRes] = await Promise.all([
    env.DB.prepare("SELECT * FROM gmail_connections WHERE user_id = ?1")
      .bind(user.id)
      .first<ConnectionRow>(),
    env.DB.prepare("SELECT * FROM mail_schedule_settings WHERE user_id = ?1")
      .bind(user.id)
      .first<SettingsRow>(),
    env.DB.prepare(
      "SELECT * FROM mail_queue WHERE user_id = ?1 ORDER BY created_at DESC LIMIT 100",
    )
      .bind(user.id)
      .all<QueueRow>(),
    env.DB.prepare(
      "SELECT email, reason, source, created_at FROM mail_suppression_list WHERE user_id = ?1 ORDER BY created_at DESC LIMIT 200",
    )
      .bind(user.id)
      .all<SuppressionRow>(),
  ]);

  const { settings, templates, templatesCustomized } = loadSettingsAndTemplates(settingsRow);
  const today = localDayKey(settings.timezone, now);
  const sentTodayRow = await env.DB.prepare(
    "SELECT COUNT(*) AS count FROM mail_queue WHERE user_id = ?1 AND sent_day = ?2 AND status = 'sent'",
  )
    .bind(user.id, today)
    .first<{ count: number }>();

  return {
    oauthConfigured: isGmailOAuthConfigured(env),
    connection: toConnectionStatus(connRow),
    settings,
    templates,
    templatesCustomized,
    sentToday: sentTodayRow?.count ?? 0,
    dailyCap: settings.dailyCap,
    queue: queueRes.results.map(toQueueItem),
    suppressionCount: suppRes.results.length,
    suppressionList: suppRes.results.map(toSuppressionEntry),
  };
}

export async function startGmailOAuth(
  env: Env,
  user: User,
  redirectUri: string,
): Promise<{ url: string; state: string; expiresAt: string }> {
  const state = randomUrlToken(24);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 15 * 60 * 1000).toISOString();
  let url: string;
  try {
    url = buildGmailAuthUrl(env, { state, redirectUri, loginHint: user.email });
  } catch (error) {
    if (error instanceof GmailApiError) throw mapGmailError(error);
    throw error;
  }

  // Prune expired states for this user before storing the new CSRF state.
  await env.DB.batch([
    env.DB.prepare("DELETE FROM mail_oauth_states WHERE user_id = ?1 AND expires_at <= ?2").bind(
      user.id,
      now.toISOString(),
    ),
    env.DB.prepare(
      `INSERT INTO mail_oauth_states (state, user_id, redirect_uri, expires_at, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5)`,
    ).bind(state, user.id, redirectUri, expiresAt, now.toISOString()),
  ]);

  return { url, state, expiresAt };
}

export async function completeGmailOAuth(
  env: Env,
  user: User,
  input: { code: string; redirectUri: string; state: string },
): Promise<GmailConnectionStatus> {
  const nowIso = new Date().toISOString();
  const consumed = await env.DB.prepare(
    `DELETE FROM mail_oauth_states
     WHERE state = ?1 AND user_id = ?2 AND redirect_uri = ?3 AND expires_at > ?4
     RETURNING state`,
  )
    .bind(input.state, user.id, input.redirectUri, nowIso)
    .first<{ state: string }>();
  if (!consumed) {
    throw new HttpError(400, "invalid_oauth_state", "This Gmail connection session expired or was already used. Please try again.");
  }

  let tokens;
  try {
    tokens = await exchangeGmailCode(env, {
      code: input.code,
      redirectUri: input.redirectUri,
      fallbackEmail: user.email,
    });
  } catch (error) {
    if (error instanceof GmailApiError) throw mapGmailError(error);
    throw error;
  }

  const encrypted = await encryptRefreshToken(env, tokens.refreshToken, user.id);
  await env.DB.prepare(
    `INSERT INTO gmail_connections (
       user_id, gmail_email, scope, encrypted_refresh_token, status,
       last_error, last_error_code, connected_at, updated_at, last_reply_check_at
     ) VALUES (?1, ?2, ?3, ?4, 'connected', NULL, NULL, ?5, ?5, NULL)
     ON CONFLICT (user_id) DO UPDATE SET
       gmail_email = excluded.gmail_email,
       scope = excluded.scope,
       encrypted_refresh_token = excluded.encrypted_refresh_token,
       status = 'connected',
       last_error = NULL,
       last_error_code = NULL,
       connected_at = excluded.connected_at,
       updated_at = excluded.updated_at`,
  )
    .bind(user.id, tokens.email, tokens.scope, encrypted, nowIso)
    .run();

  const row = await env.DB.prepare("SELECT * FROM gmail_connections WHERE user_id = ?1")
    .bind(user.id)
    .first<ConnectionRow>();
  return toConnectionStatus(row);
}

export async function disconnectGmail(env: Env, user: User): Promise<void> {
  const existing = await env.DB.prepare(
    "SELECT encrypted_refresh_token FROM gmail_connections WHERE user_id = ?1",
  )
    .bind(user.id)
    .first<{ encrypted_refresh_token: string }>();
  if (existing) {
    try {
      const refreshToken = await decryptRefreshToken(env, existing.encrypted_refresh_token, user.id);
      await revokeGmailToken(refreshToken);
    } catch {
      // Best-effort revocation; still remove stored token row cleanly.
    }
  }
  await env.DB.batch([
    env.DB.prepare("DELETE FROM gmail_connections WHERE user_id = ?1").bind(user.id),
    env.DB.prepare("UPDATE mail_schedule_settings SET enabled = 0, updated_at = ?2 WHERE user_id = ?1").bind(
      user.id,
      new Date().toISOString(),
    ),
  ]);
}

async function upsertSettingsRow(
  db: D1Database,
  userId: string,
  settings: MailScheduleSettings,
  templates: RatingMailTemplates,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO mail_schedule_settings (
         user_id, enabled, days_of_week_json, send_time, timezone, daily_cap,
         ratings_json, preview_confirmed_at, unsubscribe_text, links_json, templates_json, updated_at
       ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
       ON CONFLICT (user_id) DO UPDATE SET
         enabled = excluded.enabled,
         days_of_week_json = excluded.days_of_week_json,
         send_time = excluded.send_time,
         timezone = excluded.timezone,
         daily_cap = excluded.daily_cap,
         ratings_json = excluded.ratings_json,
         preview_confirmed_at = excluded.preview_confirmed_at,
         unsubscribe_text = excluded.unsubscribe_text,
         links_json = excluded.links_json,
         templates_json = excluded.templates_json,
         updated_at = excluded.updated_at`,
    )
    .bind(
      userId,
      settings.enabled ? 1 : 0,
      JSON.stringify(settings.daysOfWeek),
      settings.sendTime,
      settings.timezone,
      settings.dailyCap,
      JSON.stringify(settings.ratings),
      settings.previewConfirmedAt,
      settings.unsubscribeText,
      JSON.stringify(settings.links),
      JSON.stringify(templates),
      new Date().toISOString(),
    )
    .run();
}

export async function saveMailSettings(
  env: Env,
  user: User,
  incoming: MailScheduleSettings,
): Promise<MailScheduleSettings> {
  const existingRow = await env.DB.prepare("SELECT * FROM mail_schedule_settings WHERE user_id = ?1")
    .bind(user.id)
    .first<SettingsRow>();
  const current = loadSettingsAndTemplates(existingRow);

  // Never let a client forge or silently lose preview confirmation.
  const previewConfirmedAt = current.settings.previewConfirmedAt;
  if (incoming.enabled && !previewConfirmedAt) {
    throw new HttpError(
      422,
      "preview_required",
      "Preview and confirm your email draft before enabling scheduled sends.",
    );
  }
  const merged: MailScheduleSettings = { ...incoming, previewConfirmedAt };
  await upsertSettingsRow(env.DB, user.id, merged, current.templates);
  return merged;
}

export async function saveRatingTemplates(
  env: Env,
  user: User,
  templates: RatingMailTemplates,
): Promise<{ templates: RatingMailTemplates; templatesCustomized: boolean }> {
  const existingRow = await env.DB.prepare("SELECT * FROM mail_schedule_settings WHERE user_id = ?1")
    .bind(user.id)
    .first<SettingsRow>();
  const current = loadSettingsAndTemplates(existingRow);
  await upsertSettingsRow(env.DB, user.id, current.settings, templates);
  const defaults = cloneDefaultRatingMailTemplates();
  return {
    templates,
    templatesCustomized: JSON.stringify(templates) !== JSON.stringify(defaults),
  };
}

export async function resetRatingTemplates(
  env: Env,
  user: User,
): Promise<{ templates: RatingMailTemplates; templatesCustomized: boolean }> {
  const defaults = cloneDefaultRatingMailTemplates();
  return saveRatingTemplates(env, user, defaults);
}

export async function previewMail(
  env: Env,
  user: User,
  input: { leadId?: string | null; rating?: MessageRating },
): Promise<MailPreviewResult> {
  const [settingsRow, connRow, profile] = await Promise.all([
    env.DB.prepare("SELECT * FROM mail_schedule_settings WHERE user_id = ?1")
      .bind(user.id)
      .first<SettingsRow>(),
    env.DB.prepare("SELECT gmail_email FROM gmail_connections WHERE user_id = ?1")
      .bind(user.id)
      .first<{ gmail_email: string }>(),
    findProfile(env.DB, user.id),
  ]);
  const { settings, templates } = loadSettingsAndTemplates(settingsRow);

  let leadName = "Meera Nair";
  let toEmail = "meera@northlinetextiles.example";
  let company = "Northline Textiles";
  let eventName = "TexExpo Bengaluru";
  let pitch = "We can share our Q1 pilot benchmarks tailored to your team.";
  let score: number | null = 86;
  let rating: MessageRating = input.rating ?? "hot";
  let leadId: string | null = null;

  if (input.leadId) {
    const lead = await env.DB.prepare(
      `SELECT l.id, l.name, l.email, l.company, l.score_rating, l.score_points, l.score_pitch, e.name AS event_name
       FROM leads l
       LEFT JOIN events e ON e.user_id = l.user_id AND e.id = l.event_id AND e.deleted_at IS NULL
       WHERE l.user_id = ?1 AND l.id = ?2 AND l.deleted_at IS NULL`,
    )
      .bind(user.id, input.leadId)
      .first<{
        id: string;
        name: string;
        email: string;
        company: string;
        score_rating: MessageRating | null;
        score_points: number | null;
        score_pitch: string | null;
        event_name: string | null;
      }>();
    if (!lead) throw new HttpError(404, "not_found", "Lead not found.");
    leadId = lead.id;
    leadName = lead.name || lead.company || "there";
    toEmail = lead.email.trim() || "missing@example.com";
    company = lead.company;
    eventName = lead.event_name ?? "";
    pitch = lead.score_pitch ?? "";
    score = lead.score_points;
    rating = input.rating ?? lead.score_rating ?? "warm";
  }

  const unsubSampleUrl = unsubscribeUrlFor(env, "preview-token");
  const rendered = renderRatingMailDraft(
    templates[rating],
    {
      first_name: firstNameOf(leadName),
      name: leadName,
      company,
      event: eventName,
      sender_name: firstNameOf(user.name || user.email),
      sender_company: profile?.company ?? "",
      pitch,
      score,
    },
    settings.links,
    settings.unsubscribeText,
    unsubSampleUrl,
  );

  return {
    rating,
    leadId,
    toEmail,
    leadName,
    fromEmail: connRow?.gmail_email ?? null,
    subject: rendered.subject,
    body: rendered.body,
    unsubscribeLine: rendered.unsubscribeLine,
    mailtoUrl: buildMailtoUrl(toEmail, rendered.subject, rendered.body),
    outlookUrl: buildOutlookUrl(toEmail, rendered.subject, rendered.body),
  };
}

export async function confirmPreview(env: Env, user: User): Promise<MailScheduleSettings> {
  const existingRow = await env.DB.prepare("SELECT * FROM mail_schedule_settings WHERE user_id = ?1")
    .bind(user.id)
    .first<SettingsRow>();
  const current = loadSettingsAndTemplates(existingRow);
  const confirmed: MailScheduleSettings = {
    ...current.settings,
    previewConfirmedAt: new Date().toISOString(),
  };
  await upsertSettingsRow(env.DB, user.id, confirmed, current.templates);
  return confirmed;
}

export async function enqueueMail(
  env: Env,
  user: User,
  input: { leadIds?: string[]; rating?: MessageRating; scheduledFor?: string; sendNow?: boolean },
): Promise<MailEnqueueResult> {
  const [settingsRow, profile, suppRes] = await Promise.all([
    env.DB.prepare("SELECT * FROM mail_schedule_settings WHERE user_id = ?1")
      .bind(user.id)
      .first<SettingsRow>(),
    findProfile(env.DB, user.id),
    env.DB.prepare("SELECT email FROM mail_suppression_list WHERE user_id = ?1")
      .bind(user.id)
      .all<{ email: string }>(),
  ]);
  const { settings, templates } = loadSettingsAndTemplates(settingsRow);
  if (!settings.previewConfirmedAt) {
    throw new HttpError(
      422,
      "preview_required",
      "Preview and confirm your email draft before queueing emails.",
    );
  }

  const suppressed = new Set(suppRes.results.map((r) => r.email.toLowerCase()));

  let leadRows: Array<{
    id: string;
    name: string;
    email: string;
    company: string;
    score_rating: MessageRating | null;
    score_points: number | null;
    score_pitch: string | null;
    event_name: string | null;
  }>;

  if (input.leadIds && input.leadIds.length > 0) {
    const uniqueLeadIds = [...new Set(input.leadIds)];
    const res = await env.DB.prepare(
      `SELECT l.id, l.name, l.email, l.company, l.score_rating, l.score_points, l.score_pitch, e.name AS event_name
       FROM leads l
       LEFT JOIN events e ON e.user_id = l.user_id AND e.id = l.event_id AND e.deleted_at IS NULL
       WHERE l.user_id = ?1 AND l.deleted_at IS NULL AND l.id IN (SELECT value FROM json_each(?2))`,
    )
      .bind(user.id, JSON.stringify(uniqueLeadIds))
      .all<(typeof leadRows)[number]>();
    leadRows = res.results;
  } else {
    const targetRatings = input.rating ? [input.rating] : settings.ratings;
    const placeholders = targetRatings.map((_, i) => `?${i + 2}`).join(", ");
    const res = await env.DB.prepare(
      `SELECT l.id, l.name, l.email, l.company, l.score_rating, l.score_points, l.score_pitch, e.name AS event_name
       FROM leads l
       LEFT JOIN events e ON e.user_id = l.user_id AND e.id = l.event_id AND e.deleted_at IS NULL
       WHERE l.user_id = ?1 AND l.deleted_at IS NULL AND l.score_rating IN (${placeholders})`,
    )
      .bind(user.id, ...targetRatings)
      .all<(typeof leadRows)[number]>();
    leadRows = res.results;
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const scheduledFor = input.sendNow ? nowIso : input.scheduledFor ?? nextScheduledAt(settings, now);
  const queued: MailQueueItem[] = [];
  const skipped: Array<{ leadId: string; reason: string }> = [];

  for (const lead of leadRows) {
    const email = lead.email.trim().toLowerCase();
    if (!isSingleAddress(email)) {
      skipped.push({ leadId: lead.id, reason: "Missing valid email address" });
      continue;
    }
    const rating = input.rating ?? lead.score_rating;
    if (!rating) {
      skipped.push({ leadId: lead.id, reason: "Lead is not rated yet" });
      continue;
    }
    if (suppressed.has(email)) {
      skipped.push({ leadId: lead.id, reason: "Email is on your suppression list" });
      continue;
    }

    const replied = await env.DB.prepare(
      "SELECT 1 FROM followup_sequences WHERE user_id = ?1 AND lead_id = ?2 AND status = 'replied' LIMIT 1",
    )
      .bind(user.id, lead.id)
      .first();
    if (replied) {
      skipped.push({ leadId: lead.id, reason: "Lead already replied" });
      continue;
    }

    const id = crypto.randomUUID().replace(/-/g, "");
    const unsubToken = randomUrlToken(24);
    const rendered = renderRatingMailDraft(
      templates[rating],
      {
        first_name: firstNameOf(lead.name),
        name: lead.name,
        company: lead.company,
        event: lead.event_name ?? "",
        sender_name: firstNameOf(user.name || user.email),
        sender_company: profile?.company ?? "",
        pitch: lead.score_pitch ?? "",
        score: lead.score_points,
      },
      settings.links,
      settings.unsubscribeText,
      unsubscribeUrlFor(env, unsubToken),
    );

    // Queueing all rated leads again must not repeat an email that this address already got, or may have got
    // ('interrupted'), or that waits for it, also as another lead. An edited template makes another email, and
    // so does another name. The token is the only part that always differs.
    const inserted = await env.DB.prepare(
      `INSERT INTO mail_queue (
         user_id, id, lead_id, lead_name, to_email, rating, subject, body, unsubscribe_token,
         status, attempts, max_attempts, scheduled_for, next_attempt_at,
         sent_at, sent_day, last_error, last_error_code, gmail_message_id, gmail_thread_id,
         replied_at, created_at, updated_at
       ) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'pending', 0, 3, ?10, ?10, NULL, NULL, NULL, NULL, NULL, NULL, NULL, ?11, ?11
       WHERE NOT EXISTS (
         SELECT 1 FROM mail_queue
         WHERE user_id = ?1 AND lower(to_email) = ?5 AND subject = ?7
           AND replace(body, unsubscribe_token, '') = replace(?8, ?9, '')
           AND (status IN ('pending', 'retry', 'sending', 'sent') OR last_error_code = 'interrupted'))
       ON CONFLICT DO NOTHING
       RETURNING *`,
    )
      .bind(
        user.id,
        id,
        lead.id,
        lead.name,
        email,
        rating,
        rendered.subject,
        rendered.body,
        unsubToken,
        scheduledFor,
        nowIso,
      )
      .first<QueueRow>();

    if (!inserted) {
      skipped.push({ leadId: lead.id, reason: "Already queued or sent" });
      continue;
    }
    queued.push(toQueueItem(inserted));
  }

  return { queued, skipped };
}

export async function listQueue(env: Env, user: User): Promise<MailQueueItem[]> {
  const { results } = await env.DB.prepare(
    "SELECT * FROM mail_queue WHERE user_id = ?1 ORDER BY created_at DESC LIMIT 100",
  )
    .bind(user.id)
    .all<QueueRow>();
  return results.map(toQueueItem);
}

export async function cancelQueueItem(env: Env, user: User, itemId: string): Promise<MailQueueItem> {
  const row = await env.DB.prepare(
    `UPDATE mail_queue
     SET status = 'stopped', last_error = 'Cancelled by user', updated_at = ?3
     WHERE user_id = ?1 AND id = ?2 AND status IN ('pending', 'retry', 'failed')
     RETURNING *`,
  )
    .bind(user.id, itemId, new Date().toISOString())
    .first<QueueRow>();
  if (!row) throw new HttpError(404, "not_found", "Queued email not found or already sent.");
  return toQueueItem(row);
}

export async function retryQueueItem(env: Env, user: User, itemId: string): Promise<MailQueueItem> {
  const nowIso = new Date().toISOString();
  let row: QueueRow | null;
  try {
    // An interrupted email is the user's to retry, also if a copy of it was interrupted too. That copy then
    // no longer stands in the way, as this one is sent for both.
    const [retried] = await env.DB.batch<QueueRow>([
      env.DB.prepare(
        `UPDATE mail_queue
         SET status = 'pending', attempts = 0, next_attempt_at = ?3, last_error = NULL, last_error_code = NULL, updated_at = ?3
         WHERE user_id = ?1 AND id = ?2 AND status IN ('failed', 'retry', 'stopped')
           AND NOT EXISTS (${SAME_EMAIL} AND (o.status = 'sent'
             OR (o.last_error_code = 'interrupted' AND mail_queue.last_error_code IS NOT 'interrupted')))
         RETURNING *`,
      ).bind(user.id, itemId, nowIso),
      env.DB.prepare(
        `UPDATE mail_queue
         SET last_error_code = 'duplicate', updated_at = ?3
         WHERE user_id = ?1 AND last_error_code = 'interrupted'
           AND EXISTS (${SAME_EMAIL} AND o.id = ?2 AND o.status = 'pending' AND o.updated_at = ?3)`,
      ).bind(user.id, itemId, nowIso),
    ]);
    row = retried!.results[0] ?? null;
  } catch (error) {
    if (error instanceof Error && /UNIQUE constraint failed/.test(error.message)) {
      throw new HttpError(409, "already_queued", "Another email to this lead is already queued.");
    }
    throw error;
  }
  if (row) return toQueueItem(row);

  const refused = await env.DB.prepare(
    "SELECT 1 FROM mail_queue WHERE user_id = ?1 AND id = ?2 AND status IN ('failed', 'retry', 'stopped')",
  )
    .bind(user.id, itemId)
    .first();
  if (refused) {
    throw new HttpError(409, "already_sent", "The same email was already sent, or may have been sent, to this address.");
  }
  throw new HttpError(404, "not_found", "Email cannot be retried.");
}

export async function markQueueItemReplied(env: Env, user: User, itemId: string): Promise<MailQueueItem> {
  const existing = await env.DB.prepare("SELECT * FROM mail_queue WHERE user_id = ?1 AND id = ?2")
    .bind(user.id, itemId)
    .first<QueueRow>();
  if (!existing) throw new HttpError(404, "not_found", "Queue item not found.");

  const nowIso = new Date().toISOString();
  const stmts = [
    env.DB.prepare(
      `UPDATE mail_queue
       SET replied_at = COALESCE(replied_at, ?3),
           status = CASE WHEN status IN ('pending', 'retry') THEN 'stopped' ELSE status END,
           last_error = CASE WHEN status IN ('pending', 'retry') THEN 'Stopped: lead replied' ELSE last_error END,
           updated_at = ?3
       WHERE user_id = ?1 AND id = ?2`,
    ).bind(user.id, itemId, nowIso),
    env.DB.prepare(
      `UPDATE mail_queue
       SET status = 'stopped', last_error = 'Stopped: lead replied', last_error_code = 'replied', replied_at = ?3, updated_at = ?3
       WHERE user_id = ?1 AND lower(to_email) = lower(?2) AND status IN ('pending', 'retry')`,
    ).bind(user.id, existing.to_email, nowIso),
    env.DB.prepare(
      `INSERT INTO mail_suppression_list (user_id, email, reason, source, created_at)
       VALUES (?1, ?2, 'reply', 'manual_reply', ?3)
       ON CONFLICT (user_id, email) DO NOTHING`,
    ).bind(user.id, existing.to_email.toLowerCase(), nowIso),
  ];
  if (existing.lead_id) {
    stmts.push(
      env.DB.prepare(
        `UPDATE followup_sequences
         SET status = 'replied', replied_at = COALESCE(replied_at, ?3), updated_at = ?3
         WHERE user_id = ?1 AND lead_id = ?2 AND status = 'active'`,
      ).bind(user.id, existing.lead_id, nowIso),
      env.DB.prepare(
        `UPDATE followup_steps
         SET status = 'stopped'
         WHERE user_id = ?1 AND status IN ('draft', 'failed')
           AND sequence_id IN (SELECT id FROM followup_sequences WHERE user_id = ?1 AND lead_id = ?2)`,
      ).bind(user.id, existing.lead_id),
    );
  }
  await env.DB.batch(stmts);

  const updated = await env.DB.prepare("SELECT * FROM mail_queue WHERE user_id = ?1 AND id = ?2")
    .bind(user.id, itemId)
    .first<QueueRow>();
  return toQueueItem(updated!);
}

export async function listSuppression(env: Env, user: User): Promise<MailSuppressionEntry[]> {
  const { results } = await env.DB.prepare(
    "SELECT email, reason, source, created_at FROM mail_suppression_list WHERE user_id = ?1 ORDER BY created_at DESC LIMIT 200",
  )
    .bind(user.id)
    .all<SuppressionRow>();
  return results.map(toSuppressionEntry);
}

export async function addSuppression(
  env: Env,
  user: User,
  emailRaw: string,
  reason: MailSuppressionReason,
  source = "manual",
): Promise<MailSuppressionEntry> {
  const email = emailRaw.trim().toLowerCase();
  const nowIso = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO mail_suppression_list (user_id, email, reason, source, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5)
       ON CONFLICT (user_id, email) DO UPDATE SET
         reason = excluded.reason,
         source = excluded.source`,
    ).bind(user.id, email, reason, source, nowIso),
    env.DB.prepare(
      `UPDATE mail_queue
       SET status = 'suppressed', last_error = ?3, last_error_code = 'suppressed', updated_at = ?4
       WHERE user_id = ?1 AND lower(to_email) = ?2 AND status IN ('pending', 'retry')`,
    ).bind(user.id, email, `Suppressed (${reason})`, nowIso),
  ]);
  const row = await env.DB.prepare(
    "SELECT email, reason, source, created_at FROM mail_suppression_list WHERE user_id = ?1 AND email = ?2",
  )
    .bind(user.id, email)
    .first<SuppressionRow>();
  return toSuppressionEntry(row!);
}

export async function removeSuppression(env: Env, user: User, emailRaw: string): Promise<void> {
  await env.DB.prepare("DELETE FROM mail_suppression_list WHERE user_id = ?1 AND email = ?2")
    .bind(user.id, emailRaw.trim().toLowerCase())
    .run();
}

/** Who an unsubscribe link is for, or null if it is not known. Changes nothing. */
export async function findUnsubscribeTarget(
  db: D1Database,
  token: string,
): Promise<{ user_id: string; to_email: string } | null> {
  return db
    .prepare("SELECT user_id, to_email FROM mail_queue WHERE unsubscribe_token = ?1 LIMIT 1")
    .bind(token)
    .first<{ user_id: string; to_email: string }>();
}

export async function unsubscribeByToken(
  db: D1Database,
  token: string,
): Promise<{ unsubscribed: boolean; email: string | null }> {
  const item = await findUnsubscribeTarget(db, token);
  if (!item) return { unsubscribed: false, email: null };

  const email = item.to_email.trim().toLowerCase();
  const nowIso = new Date().toISOString();
  await db.batch([
    db
      .prepare(
        `INSERT INTO mail_suppression_list (user_id, email, reason, source, created_at)
         VALUES (?1, ?2, 'unsubscribe', 'email_link', ?3)
         ON CONFLICT (user_id, email) DO UPDATE SET reason = 'unsubscribe', source = 'email_link'`,
      )
      .bind(item.user_id, email, nowIso),
    db
      .prepare(
        `UPDATE mail_queue
         SET status = 'suppressed', last_error = 'Unsubscribed by recipient', last_error_code = 'unsubscribe', updated_at = ?3
         WHERE user_id = ?1 AND lower(to_email) = ?2 AND status IN ('pending', 'retry')`,
      )
      .bind(item.user_id, email, nowIso),
  ]);
  return { unsubscribed: true, email };
}

/**
 * Worker cron handler core. Processes due emails safely for one user (manual trigger)
 * or all eligible users (scheduled cron). Handles token revocation, quota backoff,
 * bounce auto-suppression, daily cap thresholds, reply detection, and concurrency locks.
 */
export async function processMailQueue(
  env: Env,
  options: { userId?: string; now?: Date; ignoreSchedule?: boolean; maxPerUser?: number } = {},
): Promise<MailProcessResult> {
  const now = options.now ?? new Date();
  const summary: MailProcessResult = {
    usersChecked: 0,
    sent: 0,
    retried: 0,
    failed: 0,
    suppressed: 0,
    stoppedOnReply: 0,
    skippedDailyCap: 0,
    skippedSchedule: 0,
    skippedUnconfirmed: 0,
    tokenRevoked: 0,
    quotaHit: 0,
  };

  const settingsQuery = options.userId
    ? env.DB.prepare("SELECT * FROM mail_schedule_settings WHERE user_id = ?1").bind(options.userId)
    : env.DB.prepare("SELECT * FROM mail_schedule_settings WHERE enabled = 1");
  const { results: settingsRows } = await settingsQuery.all<SettingsRow>();

  const errors: unknown[] = [];
  for (const sRow of settingsRows) {
    summary.usersChecked++;
    try {
      await processUserMail(env, sRow, now, options, summary);
    } catch (error) {
      // Ends the run of this user only. What is left of their batch waits for the next run.
      console.error(`Mail run failed for user ${sRow.user_id}.`, error);
      errors.push(error);
    }
  }
  if (errors.length > 0) {
    console.error(`Mail run failed for ${errors.length} of ${settingsRows.length} users:`, JSON.stringify(summary));
    // Everybody had their turn, but the run did not succeed, and the caller must know.
    throw errors[0];
  }

  return summary;
}

/** The run of one user. Counts in `summary`, and throws when the database fails. */
async function processUserMail(
  env: Env,
  sRow: SettingsRow,
  now: Date,
  options: { ignoreSchedule?: boolean; maxPerUser?: number },
  summary: MailProcessResult,
): Promise<void> {
  const nowIso = now.toISOString();
  const { settings } = loadSettingsAndTemplates(sRow);

  if (!settings.previewConfirmedAt) {
    summary.skippedUnconfirmed++;
    return;
  }
  if (!options.ignoreSchedule && !isWithinScheduleWindow(settings, now)) {
    summary.skippedSchedule++;
    return;
  }

  const entitled = await env.DB.prepare(
    `SELECT
       ${planAt("?2", "?1")} AS plan,
       EXISTS (SELECT 1 FROM workspace_members m WHERE m.user_id = ?1 AND ${teamRuns("m.workspace_id", "?2")}) AS in_team`,
  )
    .bind(sRow.user_id, nowIso)
    .first<{ plan: string; in_team: number }>();
  const hasAccess =
    entitled &&
    (entitled.plan !== "free" || (env.WORKSPACES_ENABLED === "true" && entitled.in_team === 1));
  if (!hasAccess) return;

  const conn = await env.DB.prepare("SELECT * FROM gmail_connections WHERE user_id = ?1")
    .bind(sRow.user_id)
    .first<ConnectionRow>();
  if (!conn || conn.status !== "connected") return;

  // A run that was cut off leaves its mail in 'sending', where it takes a place of the daily cap and
  // cannot be cancelled. It may have been sent, so only the user can decide to send it again.
  await env.DB.prepare(
    `UPDATE mail_queue
     SET status = 'failed', last_error = ?3, last_error_code = 'interrupted', updated_at = ?4
     WHERE user_id = ?1 AND status = 'sending' AND updated_at <= ?2`,
  )
    .bind(
      sRow.user_id,
      new Date(now.getTime() - INTERRUPTED_AFTER_MS).toISOString(),
      "Sending was interrupted. Check your Gmail Sent folder before you retry.",
      nowIso,
    )
    .run();

  const today = localDayKey(settings.timezone, now);
  const sentRow = await env.DB.prepare(
    "SELECT COUNT(*) AS count FROM mail_queue WHERE user_id = ?1 AND sent_day = ?2 AND status = 'sent'",
  )
    .bind(sRow.user_id, today)
    .first<{ count: number }>();
  let sentToday = sentRow?.count ?? 0;
  if (sentToday >= settings.dailyCap) {
    summary.skippedDailyCap++;
    return;
  }

  let refreshToken: string;
  try {
    refreshToken = await decryptRefreshToken(env, conn.encrypted_refresh_token, sRow.user_id);
  } catch (error) {
    console.error(`Could not decrypt Gmail token for user ${sRow.user_id}.`, error);
    await markConnectionError(
      env.DB,
      sRow.user_id,
      "revoked",
      "Stored Gmail token could not be decrypted. Please reconnect Gmail.",
      "decrypt_failed",
      nowIso,
    );
    summary.tokenRevoked++;
    return;
  }
  if (isUnboundToken(conn.encrypted_refresh_token)) {
    await bindToken(env, conn, refreshToken).catch((error: unknown) => {
      // The token works as it is, and the next run tries again.
      console.error(`Could not bind the Gmail token of user ${sRow.user_id}.`, error);
    });
  }

  let accessToken: string;
  try {
    accessToken = await refreshGmailAccessToken(env, refreshToken);
  } catch (error) {
    if (error instanceof GmailApiError && error.kind === "token_revoked") {
      await markConnectionError(env.DB, sRow.user_id, "revoked", error.message, "token_revoked", nowIso);
      summary.tokenRevoked++;
      return;
    }
    if (error instanceof GmailApiError && error.kind === "quota_exceeded") {
      summary.quotaHit++;
      return;
    }
    console.error(`Failed refreshing Gmail token for user ${sRow.user_id}.`, error);
    return;
  }

  // Stop on reply where detectable (only if user granted gmail.readonly scope).
  if (hasOAuthScope(conn.scope, GMAIL_READONLY_SCOPE)) {
    const replyCheckOk = await checkRepliesForUser(env, conn, accessToken, nowIso, summary);
    if (!replyCheckOk) return;
  }

  const remainingCap = Math.min(options.maxPerUser ?? 25, settings.dailyCap - sentToday);
  const { results: dueRows } = await env.DB.prepare(
    `SELECT id FROM mail_queue
     WHERE user_id = ?1 AND status IN ('pending', 'retry') AND next_attempt_at <= ?2
     ORDER BY scheduled_for ASC, created_at ASC
     LIMIT ?3`,
  )
    .bind(sRow.user_id, nowIso, remainingCap)
    .all<{ id: string }>();

  for (const candidate of dueRows) {
    if (sentToday >= settings.dailyCap) {
      summary.skippedDailyCap++;
      break;
    }

    // Atomically claim the row so parallel cron runs never send the same message twice. The claim
    // also takes one place of the daily cap, which counts what other runs are sending right now.
    // A send that fails leaves 'sending', which gives its place back.
    const claimed = await env.DB.prepare(
      `UPDATE mail_queue
       SET status = 'sending', attempts = attempts + 1, sent_day = ?4, updated_at = ?3
       WHERE user_id = ?1 AND id = ?2 AND status IN ('pending', 'retry') AND next_attempt_at <= ?3
         AND (SELECT COUNT(*) FROM mail_queue
              WHERE user_id = ?1 AND sent_day = ?4 AND status IN ('sent', 'sending')) < ?5
         AND NOT EXISTS (${SAME_EMAIL} AND (o.status IN ('sent', 'sending') OR o.last_error_code = 'interrupted'))
       RETURNING *`,
    )
      .bind(sRow.user_id, candidate.id, nowIso, today, settings.dailyCap)
      .first<QueueRow>();
    if (!claimed) {
      // While the same email is still being sent for another lead, this one waits for how that ends.
      await env.DB.prepare(
        `UPDATE mail_queue
         SET status = 'stopped', last_error = 'Stopped: the same email already went to this address',
             last_error_code = 'duplicate', updated_at = ?3
         WHERE user_id = ?1 AND id = ?2 AND status IN ('pending', 'retry')
           AND EXISTS (${SAME_EMAIL} AND (o.status = 'sent' OR o.last_error_code = 'interrupted'))`,
      )
        .bind(sRow.user_id, candidate.id, nowIso)
        .run();
      continue;
    }

    const emailLower = claimed.to_email.trim().toLowerCase();

    // Re-check suppression right before sending (unsubscribe/bounce may arrive after enqueue).
    const suppressed = await env.DB.prepare(
      "SELECT reason FROM mail_suppression_list WHERE user_id = ?1 AND email = ?2",
    )
      .bind(sRow.user_id, emailLower)
      .first<{ reason: MailSuppressionReason }>();
    if (suppressed) {
      await env.DB.prepare(
        `UPDATE mail_queue
         SET status = 'suppressed', last_error = ?3, last_error_code = ?4, updated_at = ?5
         WHERE user_id = ?1 AND id = ?2`,
      )
        .bind(
          sRow.user_id,
          claimed.id,
          `Suppressed (${suppressed.reason})`,
          suppressed.reason,
          nowIso,
        )
        .run();
      summary.suppressed++;
      continue;
    }

    if (claimed.lead_id) {
      // Deleting a lead leaves its queued mail, so this is where that mail ends. Merging two leads
      // deletes one of them too, but then the person is still there as the other lead.
      const lead = await env.DB.prepare(
        `SELECT 1 FROM leads
         WHERE user_id = ?1 AND deleted_at IS NULL AND (id = ?2 OR lower(trim(email)) = ?3) LIMIT 1`,
      )
        .bind(sRow.user_id, claimed.lead_id, emailLower)
        .first();
      if (!lead) {
        await env.DB.prepare(
          `UPDATE mail_queue
           SET status = 'stopped', last_error = 'Stopped: lead deleted', last_error_code = 'lead_deleted', updated_at = ?3
           WHERE user_id = ?1 AND id = ?2`,
        )
          .bind(sRow.user_id, claimed.id, nowIso)
          .run();
        continue;
      }

      // Re-check follow-up sequence reply state before sending.
      const repliedSeq = await env.DB.prepare(
        "SELECT 1 FROM followup_sequences WHERE user_id = ?1 AND lead_id = ?2 AND status = 'replied' LIMIT 1",
      )
        .bind(sRow.user_id, claimed.lead_id)
        .first();
      if (repliedSeq) {
        await env.DB.prepare(
          `UPDATE mail_queue
           SET status = 'stopped', last_error = 'Stopped: lead replied', last_error_code = 'replied', replied_at = ?3, updated_at = ?3
           WHERE user_id = ?1 AND id = ?2`,
        )
          .bind(sRow.user_id, claimed.id, nowIso)
          .run();
        summary.stoppedOnReply++;
        continue;
      }
    }

    let sent: GmailSendResult;
    try {
      sent = await sendViaGmailApi(accessToken, {
        from: conn.gmail_email,
        to: claimed.to_email,
        subject: claimed.subject,
        body: claimed.body,
        unsubscribeUrl: unsubscribeUrlFor(env, claimed.unsubscribe_token),
        unsubscribeMailto: conn.gmail_email,
      });
    } catch (error) {
      if (error instanceof GmailApiError) {
        if (error.kind === "unconfirmed") {
          // As for a run that was cut off: only the user can decide to send it again. The rest of the
          // batch waits for the next run, so that an outage leaves one such email and not all of them.
          await env.DB.prepare(
            `UPDATE mail_queue
             SET status = 'failed', last_error = ?3, last_error_code = 'interrupted', updated_at = ?4
             WHERE user_id = ?1 AND id = ?2`,
          )
            .bind(sRow.user_id, claimed.id, error.message, nowIso)
            .run();
          summary.failed++;
          break;
        }

        if (error.kind === "token_revoked") {
          // Do not burn retry attempts when the token itself is revoked.
          await env.DB.batch([
            env.DB.prepare(
              `UPDATE mail_queue
               SET status = 'retry', attempts = MAX(0, attempts - 1),
                   next_attempt_at = ?3, last_error = ?4, last_error_code = 'token_revoked', updated_at = ?3
               WHERE user_id = ?1 AND id = ?2`,
            ).bind(sRow.user_id, claimed.id, nowIso, error.message),
            env.DB.prepare(
              `UPDATE gmail_connections
               SET status = 'revoked', last_error = ?2, last_error_code = 'token_revoked', updated_at = ?3
               WHERE user_id = ?1`,
            ).bind(sRow.user_id, error.message, nowIso),
          ]);
          summary.tokenRevoked++;
          summary.retried++;
          break;
        }

        if (error.kind === "quota_exceeded") {
          const nextAt = new Date(now.getTime() + retryBackoffMs(claimed.attempts, "quota_exceeded")).toISOString();
          await env.DB.prepare(
            `UPDATE mail_queue
             SET status = 'retry', next_attempt_at = ?3, last_error = ?4, last_error_code = 'quota_exceeded', updated_at = ?5
             WHERE user_id = ?1 AND id = ?2`,
          )
            .bind(sRow.user_id, claimed.id, nextAt, error.message, nowIso)
            .run();
          summary.quotaHit++;
          summary.retried++;
          break;
        }

        if (error.kind === "bounce") {
          await env.DB.batch([
            env.DB.prepare(
              `UPDATE mail_queue
               SET status = 'failed', last_error = ?3, last_error_code = 'bounce', updated_at = ?4
               WHERE user_id = ?1 AND id = ?2`,
            ).bind(sRow.user_id, claimed.id, error.message, nowIso),
            env.DB.prepare(
              `INSERT INTO mail_suppression_list (user_id, email, reason, source, created_at)
               VALUES (?1, ?2, 'bounce', 'gmail_send', ?3)
               ON CONFLICT (user_id, email) DO UPDATE SET reason = 'bounce', source = 'gmail_send'`,
            ).bind(sRow.user_id, emailLower, nowIso),
            env.DB.prepare(
              `UPDATE mail_queue
               SET status = 'suppressed', last_error = 'Suppressed after bounce', last_error_code = 'bounce', updated_at = ?3
               WHERE user_id = ?1 AND lower(to_email) = ?2 AND status IN ('pending', 'retry')`,
            ).bind(sRow.user_id, emailLower, nowIso),
          ]);
          summary.failed++;
          continue;
        }

        // Transient error: retry with backoff until max_attempts.
        if (claimed.attempts < claimed.max_attempts) {
          const nextAt = new Date(now.getTime() + retryBackoffMs(claimed.attempts, "transient")).toISOString();
          await env.DB.prepare(
            `UPDATE mail_queue
             SET status = 'retry', next_attempt_at = ?3, last_error = ?4, last_error_code = 'transient', updated_at = ?5
             WHERE user_id = ?1 AND id = ?2`,
          )
            .bind(sRow.user_id, claimed.id, nextAt, error.message, nowIso)
            .run();
          summary.retried++;
        } else {
          await env.DB.prepare(
            `UPDATE mail_queue
             SET status = 'failed', last_error = ?3, last_error_code = 'transient_exhausted', updated_at = ?4
             WHERE user_id = ?1 AND id = ?2`,
          )
            .bind(sRow.user_id, claimed.id, error.message, nowIso)
            .run();
          summary.failed++;
        }
        continue;
      }

      // Unexpected runtime error: preserve row as retry or failed.
      const msg = error instanceof Error ? error.message : "Unexpected send error.";
      const status = claimed.attempts < claimed.max_attempts ? "retry" : "failed";
      const nextAt = new Date(now.getTime() + retryBackoffMs(claimed.attempts, "transient")).toISOString();
      await env.DB.prepare(
        `UPDATE mail_queue
         SET status = ?3, next_attempt_at = ?4, last_error = ?5, last_error_code = 'unexpected', updated_at = ?6
         WHERE user_id = ?1 AND id = ?2`,
      )
        .bind(sRow.user_id, claimed.id, status, nextAt, msg, nowIso)
        .run();
      if (status === "retry") summary.retried++;
      else summary.failed++;
      continue;
    }

    // Not in the try above: the email is out, so a database error here must never lead to a retry of it.
    const markSent = env.DB.prepare(
      `UPDATE mail_queue
       SET status = 'sent', sent_at = ?3, sent_day = ?4, gmail_message_id = ?5, gmail_thread_id = ?6,
           last_error = NULL, last_error_code = NULL, updated_at = ?3
       WHERE user_id = ?1 AND id = ?2`,
    ).bind(sRow.user_id, claimed.id, nowIso, today, sent.id, sent.threadId);
    await markSent.run().catch(async (error: unknown) => {
      console.error(`Email ${claimed.id} was sent as ${sent.id}, but not saved as sent. Trying once more.`, error);
      // If this fails too, the run of this user ends, and the email stays in 'sending' until it is given up as
      // interrupted.
      await markSent.run();
    });
    sentToday++;
    summary.sent++;
  }
}

/** Encrypts a token from before tokens were bound to their user again, so that it is. */
async function bindToken(env: Env, conn: ConnectionRow, refreshToken: string): Promise<void> {
  const bound = await encryptRefreshToken(env, refreshToken, conn.user_id);
  // Only if it is still the same token, as the user may have connected Gmail again just now.
  await env.DB.prepare(
    "UPDATE gmail_connections SET encrypted_refresh_token = ?2 WHERE user_id = ?1 AND encrypted_refresh_token = ?3",
  )
    .bind(conn.user_id, bound, conn.encrypted_refresh_token)
    .run();
}

async function markConnectionError(
  db: D1Database,
  userId: string,
  status: "revoked" | "error",
  message: string,
  code: string,
  nowIso: string,
): Promise<void> {
  await db
    .prepare(
      `UPDATE gmail_connections
       SET status = ?2, last_error = ?3, last_error_code = ?4, updated_at = ?5
       WHERE user_id = ?1`,
    )
    .bind(userId, status, message, code, nowIso)
    .run();
}

async function checkRepliesForUser(
  env: Env,
  conn: ConnectionRow,
  accessToken: string,
  nowIso: string,
  summary: MailProcessResult,
): Promise<boolean> {
  const { results: sentThreads } = await env.DB.prepare(
    `SELECT id, lead_id, to_email, gmail_thread_id FROM mail_queue
     WHERE user_id = ?1 AND status = 'sent' AND gmail_thread_id IS NOT NULL AND replied_at IS NULL
     ORDER BY sent_at DESC LIMIT 20`,
  )
    .bind(conn.user_id)
    .all<{ id: string; lead_id: string | null; to_email: string; gmail_thread_id: string }>();

  for (const row of sentThreads) {
    try {
      const replied = await detectThreadReply(accessToken, row.gmail_thread_id, conn.gmail_email);
      if (!replied) continue;
      const stmts = [
        env.DB.prepare("UPDATE mail_queue SET replied_at = ?3, updated_at = ?3 WHERE user_id = ?1 AND id = ?2").bind(
          conn.user_id,
          row.id,
          nowIso,
        ),
        env.DB.prepare(
          `UPDATE mail_queue
           SET status = 'stopped', last_error = 'Stopped: reply detected in Gmail thread', last_error_code = 'replied', replied_at = ?3, updated_at = ?3
           WHERE user_id = ?1 AND lower(to_email) = lower(?2) AND status IN ('pending', 'retry')`,
        ).bind(conn.user_id, row.to_email, nowIso),
        env.DB.prepare(
          `INSERT INTO mail_suppression_list (user_id, email, reason, source, created_at)
           VALUES (?1, ?2, 'reply', 'gmail_thread', ?3)
           ON CONFLICT (user_id, email) DO NOTHING`,
        ).bind(conn.user_id, row.to_email.toLowerCase(), nowIso),
      ];
      if (row.lead_id) {
        stmts.push(
          env.DB.prepare(
            `UPDATE followup_sequences
             SET status = 'replied', replied_at = COALESCE(replied_at, ?3), updated_at = ?3
             WHERE user_id = ?1 AND lead_id = ?2 AND status = 'active'`,
          ).bind(conn.user_id, row.lead_id, nowIso),
        );
      }
      await env.DB.batch(stmts);
      summary.stoppedOnReply++;
    } catch (error) {
      if (error instanceof GmailApiError && error.kind === "token_revoked") {
        await markConnectionError(env.DB, conn.user_id, "revoked", error.message, "token_revoked", nowIso);
        summary.tokenRevoked++;
        return false;
      }
    }
  }

  await env.DB.prepare("UPDATE gmail_connections SET last_reply_check_at = ?2 WHERE user_id = ?1")
    .bind(conn.user_id, nowIso)
    .run();
  return true;
}
