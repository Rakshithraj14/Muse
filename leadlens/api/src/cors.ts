import type { Env } from "./router";

/** The API only serves data, and small pages for link previews that need nothing but their inline styles. */
const contentSecurityPolicy = (formAction: string) =>
  `default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action ${formAction}; frame-ancestors 'none'`;
/** For a page with a form that posts back to this API. A response that sets its own policy keeps it. */
export const FORM_PAGE_POLICY = contentSecurityPolicy("'self'");
const SECURITY_HEADERS = {
  "Content-Security-Policy": contentSecurityPolicy("'none'"),
  "Referrer-Policy": "no-referrer",
  "Strict-Transport-Security": "max-age=31536000",
  "X-Content-Type-Options": "nosniff",
};

/** Adds the security headers, and lets the web app, which runs on another origin, read the answer. */
export function withCors(request: Request, env: Env, response: Response): Response {
  const headers = new Headers(response.headers);
  const ownPolicy = headers.get("Content-Security-Policy");
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) headers.set(name, value);
  if (ownPolicy) headers.set("Content-Security-Policy", ownPolicy);
  headers.set("Cache-Control", "no-store");
  headers.append("Vary", "Origin");
  const origin = request.headers.get("Origin");
  if (origin && allowedOrigins(env).includes(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
    if (request.method === "OPTIONS") {
      headers.set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE");
      headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type");
      headers.set("Access-Control-Max-Age", "86400");
    }
  }
  return new Response(response.body, { status: response.status, headers });
}

export function allowedOrigins(env: Env): string[] {
  return (env.ALLOWED_ORIGINS ?? "").split(",").map((origin) => origin.trim()).filter(Boolean);
}
