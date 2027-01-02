import { GMAIL_SEND_SCOPE, hasOAuthScope } from "@leadlens/shared/mail";
import type { Env } from "../router";
import { isGmailTokenKeyConfigured } from "./crypto";

export const DEFAULT_GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
export const DEFAULT_GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const DEFAULT_GOOGLE_USERINFO_URL = "https://www.googleapis.com/oauth2/v3/userinfo";
export const DEFAULT_GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke";
export const DEFAULT_GMAIL_API_BASE = "https://gmail.googleapis.com/gmail/v1";

const DEFAULT_TIMEOUT_MS = 15_000;

export type GmailErrorKind =
  | "not_configured"
  | "invalid_code"
  | "missing_refresh_token"
  | "missing_scope"
  | "token_revoked"
  | "quota_exceeded"
  | "bounce"
  /** Gmail may or may not have sent the email. It knows no idempotency key, so a retry could send it twice. */
  | "unconfirmed"
  | "transient";

export class GmailApiError extends Error {
  constructor(
    readonly kind: GmailErrorKind,
    message: string,
    readonly retryable: boolean,
    readonly status?: number,
  ) {
    super(message);
  }
}

export interface GmailTokenResponse {
  accessToken: string;
  refreshToken: string;
  scope: string;
  email: string;
}

export interface GmailSendRequest {
  from: string;
  to: string;
  subject: string;
  body: string;
  unsubscribeUrl?: string | null;
  unsubscribeMailto?: string | null;
}

export interface GmailSendResult {
  id: string;
  threadId: string | null;
}

export interface GmailTransport {
  fetcher: typeof fetch;
  authUrl?: string;
  tokenUrl?: string;
  userinfoUrl?: string;
  revokeUrl?: string;
  gmailApiBase?: string;
  timeoutMs?: number;
}

let customTransport: GmailTransport | null = null;

/** Allows tests to point Gmail OAuth and send requests at mocks or a local HTTP server. */
export function setGmailTransport(transport: GmailTransport | null): void {
  customTransport = transport;
}

function transport(): Required<GmailTransport> {
  return {
    fetcher: customTransport?.fetcher ?? ((...args) => fetch(...args)),
    authUrl: customTransport?.authUrl ?? DEFAULT_GOOGLE_AUTH_URL,
    tokenUrl: customTransport?.tokenUrl ?? DEFAULT_GOOGLE_TOKEN_URL,
    userinfoUrl: customTransport?.userinfoUrl ?? DEFAULT_GOOGLE_USERINFO_URL,
    revokeUrl: customTransport?.revokeUrl ?? DEFAULT_GOOGLE_REVOKE_URL,
    gmailApiBase: customTransport?.gmailApiBase ?? DEFAULT_GMAIL_API_BASE,
    timeoutMs: customTransport?.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  };
}

export function isGmailOAuthConfigured(env: Env): boolean {
  return Boolean(
    env.GOOGLE_CLIENT_ID?.endsWith(".apps.googleusercontent.com") &&
      env.GOOGLE_CLIENT_SECRET?.trim() &&
      isGmailTokenKeyConfigured(env),
  );
}

export function buildGmailAuthUrl(
  env: Env,
  input: { state: string; redirectUri: string; loginHint?: string | null },
): string {
  if (!isGmailOAuthConfigured(env)) {
    throw new GmailApiError(
      "not_configured",
      "Gmail connection is not configured on the server yet.",
      false,
    );
  }
  const params = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID!,
    redirect_uri: input.redirectUri,
    response_type: "code",
    scope: `${GMAIL_SEND_SCOPE} openid email`,
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state: input.state,
  });
  if (input.loginHint) params.set("login_hint", input.loginHint);
  return `${transport().authUrl}?${params.toString()}`;
}

async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
  const { fetcher, timeoutMs } = transport();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetcher(url, { ...init, signal: controller.signal });
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new GmailApiError("transient", "Google timed out. Will retry shortly.", true);
    }
    throw new GmailApiError("transient", "Could not reach Google. Will retry shortly.", true);
  } finally {
    clearTimeout(timer);
  }
}

async function safeJson(response: Response): Promise<Record<string, unknown>> {
  try {
    const parsed = await response.json();
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function extractErrorText(data: Record<string, unknown>): string {
  const parts: string[] = [];
  if (typeof data.error === "string") parts.push(data.error);
  if (typeof data.error_description === "string") parts.push(data.error_description);
  const errObj = data.error;
  if (errObj && typeof errObj === "object") {
    const nested = errObj as Record<string, unknown>;
    if (typeof nested.message === "string") parts.push(nested.message);
    if (typeof nested.status === "string") parts.push(nested.status);
    if (Array.isArray(nested.errors)) {
      for (const item of nested.errors) {
        if (item && typeof item === "object") {
          const reason = (item as Record<string, unknown>).reason;
          const message = (item as Record<string, unknown>).message;
          if (typeof reason === "string") parts.push(reason);
          if (typeof message === "string") parts.push(message);
        }
      }
    }
  }
  return parts.join(" ");
}

function decodeJwtEmail(idToken: unknown): string | null {
  if (typeof idToken !== "string") return null;
  const part = idToken.split(".")[1];
  if (!part) return null;
  try {
    const padded = part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "=");
    const payload = JSON.parse(atob(padded)) as Record<string, unknown>;
    return typeof payload.email === "string" && payload.email.includes("@") ? payload.email : null;
  } catch {
    return null;
  }
}

export async function exchangeGmailCode(
  env: Env,
  input: { code: string; redirectUri: string; fallbackEmail?: string },
): Promise<GmailTokenResponse> {
  if (!isGmailOAuthConfigured(env)) {
    throw new GmailApiError(
      "not_configured",
      "Gmail connection is not configured on the server yet.",
      false,
    );
  }
  const body = new URLSearchParams({
    code: input.code,
    client_id: env.GOOGLE_CLIENT_ID!,
    client_secret: env.GOOGLE_CLIENT_SECRET!,
    redirect_uri: input.redirectUri,
    grant_type: "authorization_code",
  });
  const response = await fetchWithTimeout(transport().tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  const data = await safeJson(response);
  if (!response.ok) {
    const msg = extractErrorText(data);
    if (response.status === 429) {
      throw new GmailApiError("quota_exceeded", "Google rate limit reached. Try again soon.", true, 429);
    }
    if (response.status >= 500) {
      throw new GmailApiError("transient", "Google OAuth is temporarily unavailable.", true, response.status);
    }
    throw new GmailApiError(
      "invalid_code",
      msg ? `Google rejected the authorization code: ${msg}` : "Google rejected the authorization code.",
      false,
      response.status,
    );
  }

  const accessToken = typeof data.access_token === "string" ? data.access_token : "";
  const refreshToken = typeof data.refresh_token === "string" ? data.refresh_token : "";
  const scope = typeof data.scope === "string" ? data.scope : "";
  if (!accessToken) {
    throw new GmailApiError("invalid_code", "Google did not return an access token.", false);
  }
  if (!refreshToken) {
    throw new GmailApiError(
      "missing_refresh_token",
      "Google did not return a refresh token. Disconnect LeadLens in your Google Account and reconnect with consent.",
      false,
    );
  }
  if (!hasOAuthScope(scope, GMAIL_SEND_SCOPE)) {
    throw new GmailApiError(
      "missing_scope",
      "Please allow Gmail send permission (gmail.send) to schedule emails.",
      false,
    );
  }

  let email = decodeJwtEmail(data.id_token) ?? "";
  if (!email) {
    const infoRes = await fetchWithTimeout(transport().userinfoUrl, {
      headers: { Authorization: `Bearer ${accessToken}` },
    }).catch(() => null);
    if (infoRes?.ok) {
      const info = await safeJson(infoRes);
      if (typeof info.email === "string" && info.email.includes("@")) email = info.email;
    }
  }
  if (!email) email = input.fallbackEmail ?? "";
  if (!email) {
    throw new GmailApiError("invalid_code", "Could not read your Gmail address from Google.", false);
  }
  return { accessToken, refreshToken, scope, email: email.toLowerCase() };
}

export async function refreshGmailAccessToken(env: Env, refreshToken: string): Promise<string> {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
    throw new GmailApiError("not_configured", "Gmail OAuth credentials are not configured.", false);
  }
  const body = new URLSearchParams({
    refresh_token: refreshToken,
    client_id: env.GOOGLE_CLIENT_ID,
    client_secret: env.GOOGLE_CLIENT_SECRET,
    grant_type: "refresh_token",
  });
  const response = await fetchWithTimeout(transport().tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  const data = await safeJson(response);
  if (response.ok && typeof data.access_token === "string" && data.access_token) {
    return data.access_token;
  }
  const text = extractErrorText(data);
  if (
    response.status === 401 ||
    /invalid_grant|token has been expired or revoked|unauthorized_client/i.test(text)
  ) {
    throw new GmailApiError(
      "token_revoked",
      "Gmail access was revoked or expired. Reconnect Gmail in Settings to resume sending.",
      false,
      response.status,
    );
  }
  if (response.status === 429 || /rate.?limit|quota/i.test(text)) {
    throw new GmailApiError(
      "quota_exceeded",
      "Google token rate limit reached. Will retry later.",
      true,
      response.status,
    );
  }
  throw new GmailApiError(
    "transient",
    text ? `Could not refresh Gmail token: ${text}` : "Could not refresh Gmail token.",
    true,
    response.status,
  );
}

export async function revokeGmailToken(refreshToken: string): Promise<void> {
  const body = new URLSearchParams({ token: refreshToken });
  await fetchWithTimeout(transport().revokeUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  }).catch(() => undefined);
}

function sanitizeHeader(value: string): string {
  return value.replace(/[\r\n]+/g, " ").trim();
}

function encodeBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]!);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function encodeMimeSubject(subject: string): string {
  const clean = sanitizeHeader(subject);
  if (/^[\x20-\x7e]*$/.test(clean)) return clean;
  const bytes = new TextEncoder().encode(clean);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]!);
  return `=?UTF-8?B?${btoa(binary)}?=`;
}

/**
 * Builds an RFC 2822 plain-text UTF-8 MIME email encoded as base64url for Gmail API.
 * Strips CR/LF from headers to prevent header injection and includes RFC 8058 unsubscribe headers.
 */
export function buildRawMimeMessage(message: GmailSendRequest): string {
  const headers = [
    `From: ${sanitizeHeader(message.from)}`,
    `To: ${sanitizeHeader(message.to)}`,
    `Subject: ${encodeMimeSubject(message.subject)}`,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: 8bit",
  ];
  const unsubTargets: string[] = [];
  if (message.unsubscribeUrl) {
    unsubTargets.push(`<${sanitizeHeader(message.unsubscribeUrl).replace(/[<>]/g, "")}>`);
  }
  if (message.unsubscribeMailto) {
    unsubTargets.push(`<mailto:${sanitizeHeader(message.unsubscribeMailto).replace(/[<>]/g, "")}?subject=unsubscribe>`);
  }
  if (unsubTargets.length > 0) {
    headers.push(`List-Unsubscribe: ${unsubTargets.join(", ")}`);
    if (message.unsubscribeUrl) {
      headers.push("List-Unsubscribe-Post: List-Unsubscribe=One-Click");
    }
  }
  const normalizedBody = message.body.replace(/\r\n?/g, "\n").replace(/\n/g, "\r\n");
  return encodeBase64Url(`${headers.join("\r\n")}\r\n\r\n${normalizedBody}`);
}

const BOUNCE_PATTERN =
  /invalid to header|invalid recipient|recipient address rejected|address not found|user unknown|does not exist|mailbox unavailable|undeliverable|bounced|550\b|551\b|553\b/i;

const QUOTA_PATTERN =
  /rateLimitExceeded|userRateLimitExceeded|dailyLimitExceeded|quotaExceeded|quota exceeded|too many requests|sending limit|429\b/i;

function unconfirmedSend(status?: number): GmailApiError {
  return new GmailApiError(
    "unconfirmed",
    "Gmail did not confirm this email. Check your Gmail Sent folder before you retry.",
    false,
    status,
  );
}

export async function sendViaGmailApi(
  accessToken: string,
  message: GmailSendRequest,
): Promise<GmailSendResult> {
  const raw = buildRawMimeMessage(message);
  const response = await fetchWithTimeout(`${transport().gmailApiBase}/users/me/messages/send`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ raw }),
  }).catch(() => {
    // A timeout or a lost connection: the request may have arrived.
    throw unconfirmedSend();
  });
  const data = await safeJson(response);
  if (response.ok && typeof data.id === "string" && data.id) {
    return {
      id: data.id,
      threadId: typeof data.threadId === "string" ? data.threadId : null,
    };
  }
  // Accepted, but the answer could not be read; or a gateway that lost the answer of Gmail.
  if (response.ok || response.status === 502 || response.status === 504) throw unconfirmedSend(response.status);
  const text = extractErrorText(data);
  if (response.status === 401 || /invalidCredentials|invalid_grant|authError|unauthenticated/i.test(text)) {
    throw new GmailApiError(
      "token_revoked",
      "Gmail authorization was revoked or expired. Reconnect Gmail in Settings.",
      false,
      response.status,
    );
  }
  if (response.status === 429 || QUOTA_PATTERN.test(text)) {
    throw new GmailApiError(
      "quota_exceeded",
      "Gmail sending quota reached. Remaining emails stay queued and will retry automatically.",
      true,
      response.status,
    );
  }
  if (
    response.status === 400 ||
    response.status === 422 ||
    BOUNCE_PATTERN.test(text)
  ) {
    throw new GmailApiError(
      "bounce",
      text ? `Delivery rejected (${text}). Added to suppression list.` : "Recipient address rejected or bounced.",
      false,
      response.status,
    );
  }
  throw new GmailApiError(
    "transient",
    text ? `Gmail send failed temporarily: ${text}` : "Gmail send failed temporarily. Will retry.",
    true,
    response.status,
  );
}

/**
 * Checks whether a Gmail thread has received a reply from anyone other than the sender.
 * Only called when the connection holds `gmail.readonly` scope; returns false gracefully on 403.
 */
export async function detectThreadReply(
  accessToken: string,
  threadId: string,
  senderEmail: string,
): Promise<boolean> {
  const url = `${transport().gmailApiBase}/users/me/threads/${encodeURIComponent(threadId)}?format=metadata&metadataHeaders=From`;
  const response = await fetchWithTimeout(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  }).catch(() => null);
  if (!response) return false;
  if (response.status === 401) {
    throw new GmailApiError(
      "token_revoked",
      "Gmail authorization was revoked or expired. Reconnect Gmail in Settings.",
      false,
      401,
    );
  }
  if (!response.ok) return false;

  const data = await safeJson(response);
  const messages = Array.isArray(data.messages) ? data.messages : [];
  const mine = senderEmail.toLowerCase();
  for (const msg of messages) {
    if (!msg || typeof msg !== "object") continue;
    const payload = (msg as Record<string, unknown>).payload;
    if (!payload || typeof payload !== "object") continue;
    const headers = (payload as Record<string, unknown>).headers;
    if (!Array.isArray(headers)) continue;
    for (const h of headers) {
      if (!h || typeof h !== "object") continue;
      const name = (h as Record<string, unknown>).name;
      const value = (h as Record<string, unknown>).value;
      if (typeof name === "string" && name.toLowerCase() === "from" && typeof value === "string") {
        if (!value.toLowerCase().includes(mine)) return true;
      }
    }
  }
  return false;
}
