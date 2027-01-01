import type { User } from "@leadlens/shared";
import { errors, jwtVerify, SignJWT } from "jose";
import { HttpError } from "../http";
import type { Env, Route, RouteContext } from "../router";
import { findUser } from "./users";

const SESSION_SECONDS = 7 * 24 * 60 * 60;
const ISSUER = "leadlens-api";
const AUDIENCE = "leadlens";
const MIN_SECRET_LENGTH = 32;

export async function createSession(
  userId: string,
  env: Env,
): Promise<{ token: string; expiresAt: string }> {
  const issuedAt = Math.floor(Date.now() / 1000);
  const expiresAt = issuedAt + SESSION_SECONDS;
  const token = await new SignJWT()
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setSubject(userId)
    .setIssuedAt(issuedAt)
    .setExpirationTime(expiresAt)
    .sign(sessionKey(env));
  return { token, expiresAt: new Date(expiresAt * 1000).toISOString() };
}

/** Runs the handler only for a signed-in user who still exists. */
export function signedIn(
  handler: (context: RouteContext, user: User) => Response | Promise<Response>,
): Route["handler"] {
  return async (context) => {
    const user = await findUser(context.env.DB, await sessionUserId(context.request, context.env));
    if (!user) throw notSignedIn();
    return handler(context, user);
  };
}

/** Whose session it is, also if that user has been deleted since. */
export async function sessionUserId(request: Request, env: Env): Promise<string> {
  const key = sessionKey(env);
  const token = /^Bearer +(\S+)$/i.exec(request.headers.get("Authorization") ?? "")?.[1];
  if (!token) throw notSignedIn();
  try {
    const { payload } = await jwtVerify(token, key, {
      algorithms: ["HS256"],
      issuer: ISSUER,
      audience: AUDIENCE,
      requiredClaims: ["exp", "sub"],
    });
    return payload.sub!;
  } catch (error) {
    if (error instanceof errors.JOSEError) throw notSignedIn();
    throw error;
  }
}

export function notSignedIn(): HttpError {
  return new HttpError(401, "not_signed_in", "Sign in again.", {}, { "WWW-Authenticate": "Bearer" });
}

function sessionKey(env: Env): Uint8Array {
  const secret = env.SESSION_SECRET ?? "";
  if (secret.length < MIN_SECRET_LENGTH) {
    throw new Error(`SESSION_SECRET must have at least ${MIN_SECRET_LENGTH} characters.`);
  }
  return new TextEncoder().encode(secret);
}
