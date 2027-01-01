import { createRemoteJWKSet, errors, jwtVerify, type JWTPayload } from "jose";
import { HttpError } from "../http";
import type { Env } from "../router";

export interface GoogleProfile {
  sub: string;
  email: string;
  /** Null when Google did not send it. */
  name: string | null;
  avatarUrl: string | null;
}

// Keeps Google's keys for ten minutes and gives up on a request after five seconds.
// A failed request is not remembered, so sign-in works again as soon as Google does.
const googleKeys = createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"));

/** Every way a token itself can be bad. Anything else means the keys could not be fetched. */
const TOKEN_ERRORS = [
  errors.JWTClaimValidationFailed,
  errors.JWTExpired,
  errors.JWTInvalid,
  errors.JWSInvalid,
  errors.JWSSignatureVerificationFailed,
  errors.JWKSNoMatchingKey,
  errors.JWKSMultipleMatchingKeys,
  errors.JOSEAlgNotAllowed,
  errors.JOSENotSupported,
];

export async function verifyGoogleToken(credential: string, env: Env): Promise<GoogleProfile> {
  const payload = await verify(credential, clientId(env));
  const { sub, email } = payload;
  if (typeof sub !== "string" || !sub) throw invalidToken();
  if (typeof email !== "string" || !email || payload.email_verified !== true) {
    console.warn("Google sign-in refused: the account has no verified email.");
    throw new HttpError(403, "email_not_verified", "This Google account has no verified email.");
  }
  return { sub, email, name: textClaim(payload.name), avatarUrl: textClaim(payload.picture) };
}

async function verify(credential: string, audience: string): Promise<JWTPayload> {
  try {
    const { payload } = await jwtVerify(credential, googleKeys, {
      algorithms: ["RS256"],
      issuer: ["https://accounts.google.com", "accounts.google.com"],
      audience,
      // Without this, a token that never expires would be accepted.
      requiredClaims: ["exp", "sub"],
    });
    return payload;
  } catch (error) {
    if (TOKEN_ERRORS.some((type) => error instanceof type)) throw invalidToken();
    console.error("Google's signing keys could not be fetched.", error);
    throw new HttpError(503, "google_unavailable", "Google sign-in is unavailable. Try again.", {}, {
      "Retry-After": "5",
    });
  }
}

function invalidToken(): HttpError {
  return new HttpError(401, "invalid_google_token", "The Google sign-in is invalid or expired.");
}

function textClaim(value: unknown): string | null {
  return typeof value === "string" && value ? value : null;
}

function clientId(env: Env): string {
  const id = env.GOOGLE_CLIENT_ID;
  if (!id?.endsWith(".apps.googleusercontent.com")) throw new Error("GOOGLE_CLIENT_ID is not set.");
  return id;
}
