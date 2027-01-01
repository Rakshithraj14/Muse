import { errorResponse } from "./http";

/** Bindings and settings of the Worker. Settings may be missing if it is set up wrongly. */
export interface Env {
  DB: D1Database;
  /** Card photos and event posters in R2. */
  PHOTOS: R2Bucket;
  /** Optional KV cache for company profile drafts and fetched website text. */
  CACHE?: KVNamespace;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  /** Secret key (>= 32 chars) used to AES-256-GCM encrypt Gmail refresh tokens at rest. */
  GMAIL_TOKEN_KEY?: string;
  /** Public base URL of this API Worker, used in one-click unsubscribe links. */
  API_PUBLIC_URL?: string;
  SESSION_SECRET?: string;
  ALLOWED_ORIGINS?: string;
  /** AI scans via GPUNET OpenAI-compatible API. Off unless GPUNET_API_KEY (or legacy Gemini) is set. */
  GPUNET_API_KEY?: string;
  GPUNET_BASE_URL?: string;
  GPUNET_VISION_MODEL?: string;
  GPUNET_SCORING_MODEL?: string;
  /** Optional provider selector ("gpunet" | "gemini"). Defaults to GPUNET when GPUNET_API_KEY is set. */
  AI_PROVIDER?: string;
  /** Legacy Gemini fallback. Used when AI_PROVIDER="gemini" or GPUNET_API_KEY is unset. */
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  /** Payments are off unless both are set. */
  RAZORPAY_KEY_ID?: string;
  RAZORPAY_KEY_SECRET?: string;
  RAZORPAY_WEBHOOK_SECRET?: string;
  /** Mail sending is mocked/off unless a provider key and sender are set. */
  MAIL_API_KEY?: string;
  MAIL_FROM_EMAIL?: string;
  /** Feature flag for team workspaces ("true" enables the endpoints). */
  WORKSPACES_ENABLED?: string;
  /** Optional company enrichment provider key. */
  ENRICHMENT_API_KEY?: string;
  /** Optional Web Push VAPID keys. Sending stays off until both public and private keys are set. */
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
}

export interface RouteContext {
  request: Request;
  env: Env;
  params: Record<string, string>;
}

export interface Route {
  method: string;
  /** Path with optional parameters, e.g. "/leads/:id". */
  path: string;
  handler: (context: RouteContext) => Response | Promise<Response>;
}

function splitPath(path: string): string[] {
  return path.split("/").filter(Boolean);
}

function matchPath(pattern: string, pathname: string): Record<string, string> | null {
  const expected = splitPath(pattern);
  const actual = splitPath(pathname);
  if (expected.length !== actual.length) return null;

  const params: Record<string, string> = {};
  for (const [i, part] of expected.entries()) {
    const value = actual[i]!;
    if (part.startsWith(":")) params[part.slice(1)] = value;
    else if (part !== value) return null;
  }
  return params;
}

export async function handleRequest(
  routes: readonly Route[],
  request: Request,
  env: Env,
): Promise<Response> {
  const { pathname } = new URL(request.url);
  const allowed: string[] = [];

  for (const route of routes) {
    const params = matchPath(route.path, pathname);
    if (!params) continue;
    if (route.method === request.method) return route.handler({ request, env, params });
    allowed.push(route.method);
  }

  if (allowed.length > 0) {
    return errorResponse(405, "method_not_allowed", "Method not allowed.", {
      Allow: allowed.join(", "),
    });
  }
  return errorResponse(404, "not_found", "Not found.");
}
