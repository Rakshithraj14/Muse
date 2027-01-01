import type { Env } from "../router";

/** Bound to the user it was made for. */
const ENVELOPE_PREFIX = "v2";
/** From before tokens were bound to a user. Still read, as those users would have to reconnect Gmail. */
const UNBOUND_PREFIX = "v1";
const IV_BYTES = 12;
const MIN_KEY_LENGTH = 32;

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]!);
  return btoa(binary);
}

function fromBase64(encoded: string): Uint8Array<ArrayBuffer> {
  const binary = atob(encoded);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function isGmailTokenKeyConfigured(env: Env): boolean {
  return (env.GMAIL_TOKEN_KEY ?? "").trim().length >= MIN_KEY_LENGTH;
}

async function importEncryptionKey(env: Env): Promise<CryptoKey> {
  const raw = (env.GMAIL_TOKEN_KEY ?? "").trim();
  if (raw.length < MIN_KEY_LENGTH) {
    throw new Error(`GMAIL_TOKEN_KEY must have at least ${MIN_KEY_LENGTH} characters.`);
  }
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
  return crypto.subtle.importKey("raw", digest, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

/** True for a token that should be encrypted again, so that it is bound to its user. */
export function isUnboundToken(envelope: string): boolean {
  return envelope.startsWith(`${UNBOUND_PREFIX}:`);
}

/**
 * Encrypts a Gmail refresh token at rest using AES-256-GCM with a random 96-bit IV. The user is part
 * of what is authenticated, so a token copied into another user's row cannot be decrypted there.
 * Format: `v2:<iv_base64>:<ciphertext_and_tag_base64>`.
 */
export async function encryptRefreshToken(env: Env, plaintext: string, userId: string): Promise<string> {
  const key = await importEncryptionKey(env);
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const encoded = new TextEncoder().encode(plaintext);
  const additionalData = new TextEncoder().encode(userId);
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData }, key, encoded);
  return `${ENVELOPE_PREFIX}:${toBase64(iv)}:${toBase64(new Uint8Array(ciphertext))}`;
}

/**
 * Decrypts a refresh token envelope produced by `encryptRefreshToken`.
 * Throws if the key changed, the ciphertext was tampered with, or it belongs to another user.
 */
export async function decryptRefreshToken(env: Env, envelope: string, userId: string): Promise<string> {
  const parts = envelope.split(":");
  const isBound = parts[0] === ENVELOPE_PREFIX;
  if (parts.length !== 3 || !(isBound || parts[0] === UNBOUND_PREFIX) || !parts[1] || !parts[2]) {
    throw new Error("Stored Gmail token envelope is invalid.");
  }
  const key = await importEncryptionKey(env);
  const iv = fromBase64(parts[1]);
  if (iv.byteLength !== IV_BYTES) {
    throw new Error("Stored Gmail token IV length is invalid.");
  }
  const ciphertext = fromBase64(parts[2]);
  const algorithm = isBound
    ? { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(userId) }
    : { name: "AES-GCM", iv };
  const plaintext = await crypto.subtle.decrypt(algorithm, key, ciphertext);
  return new TextDecoder().decode(plaintext);
}

/** Generates a URL-safe random token for CSRF state or one-click unsubscribe links. */
export function randomUrlToken(byteLength = 24): string {
  const bytes = crypto.getRandomValues(new Uint8Array(byteLength));
  return toBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
