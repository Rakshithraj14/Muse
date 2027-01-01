import {
  gmailConnectCodeSchema,
  idSchema,
  mailEnqueueSchema,
  mailPreviewSchema,
  mailScheduleSettingsSchema,
  mailSuppressionAddSchema,
  mailSuppressionDeleteSchema,
  ratingMailTemplatesSchema,
} from "@leadlens/shared/schemas";
import { signedIn } from "../auth/session";
import { requireOutreach } from "../billing/entitlement";
import { allowedOrigins } from "../cors";
import { HttpError, json, parse, readBody } from "../http";
import {
  addSuppression,
  cancelQueueItem,
  completeGmailOAuth,
  confirmPreview,
  disconnectGmail,
  enqueueMail,
  getMailOverview,
  listQueue,
  listSuppression,
  markQueueItemReplied,
  previewMail,
  processMailQueue,
  removeSuppression,
  resetRatingTemplates,
  retryQueueItem,
  saveMailSettings,
  saveRatingTemplates,
  startGmailOAuth,
  unsubscribeByToken,
} from "../mail/queue";
import type { Route } from "../router";

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function unsubscribePage(title: string, message: string): Response {
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; background: #111310; color: #f5f7f0; display: grid; place-items: center; min-height: 100vh; margin: 0; padding: 1.5rem; }
  main { max-width: 28rem; background: #1a1d17; border: 1px solid #2d3228; border-radius: 20px; padding: 2rem; text-align: center; }
  h1 { margin: 0 0 0.75rem; font-size: 1.5rem; }
  p { margin: 0; color: #c5cbb9; line-height: 1.5; }
</style>
</head>
<body><main><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p></main></body>
</html>`;
  return new Response(html, {
    status: 200,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function requireAllowedRedirectUri(env: { ALLOWED_ORIGINS?: string }, redirectUri: string): string {
  const origins = allowedOrigins(env as Parameters<typeof allowedOrigins>[0]);
  if (origins.length > 0) {
    let origin = "";
    try {
      origin = new URL(redirectUri).origin;
    } catch {
      throw new HttpError(400, "invalid_redirect_uri", "Invalid OAuth redirect URI.");
    }
    if (!origins.includes(origin)) {
      throw new HttpError(400, "invalid_redirect_uri", "OAuth redirect URI is not an allowed origin.");
    }
  }
  return redirectUri;
}

export const mailRoutes: Route[] = [
  {
    method: "GET",
    path: "/mail/overview",
    handler: signedIn(async ({ env }, user) => json(await getMailOverview(env, user))),
  },
  {
    method: "GET",
    path: "/mail/oauth/url",
    handler: signedIn(async ({ request, env }, user) => {
      const redirectUri = new URL(request.url).searchParams.get("redirectUri") ?? "";
      const parsed = requireAllowedRedirectUri(
        env,
        parse(gmailConnectCodeSchema.shape.redirectUri, redirectUri),
      );
      return json(await startGmailOAuth(env, user, parsed));
    }),
  },
  {
    method: "POST",
    path: "/mail/oauth/callback",
    handler: signedIn(async ({ request, env }, user) => {
      const body = await readBody(request, gmailConnectCodeSchema);
      requireAllowedRedirectUri(env, body.redirectUri);
      const connection = await completeGmailOAuth(env, user, body);
      return json({ connection });
    }),
  },
  {
    method: "DELETE",
    path: "/mail/connection",
    handler: signedIn(async ({ env }, user) => {
      await disconnectGmail(env, user);
      return json({ disconnected: true });
    }),
  },
  {
    method: "PUT",
    path: "/mail/settings",
    handler: signedIn(async ({ request, env }, user) => {
      const body = await readBody(request, mailScheduleSettingsSchema);
      return json({ settings: await saveMailSettings(env, user, body) });
    }),
  },
  {
    method: "PUT",
    path: "/mail/templates",
    handler: signedIn(async ({ request, env }, user) => {
      const body = await readBody(request, ratingMailTemplatesSchema);
      return json(await saveRatingTemplates(env, user, body));
    }),
  },
  {
    method: "DELETE",
    path: "/mail/templates",
    handler: signedIn(async ({ env }, user) => json(await resetRatingTemplates(env, user))),
  },
  {
    method: "POST",
    path: "/mail/preview",
    handler: signedIn(async ({ request, env }, user) => {
      const body = await readBody(request, mailPreviewSchema);
      return json(await previewMail(env, user, body));
    }),
  },
  {
    method: "POST",
    path: "/mail/preview/confirm",
    handler: signedIn(async ({ env }, user) => json({ settings: await confirmPreview(env, user) })),
  },
  {
    method: "GET",
    path: "/mail/queue",
    handler: signedIn(async ({ env }, user) => json({ queue: await listQueue(env, user) })),
  },
  {
    method: "POST",
    path: "/mail/queue",
    handler: signedIn(async ({ request, env }, user) => {
      await requireOutreach(env, user);
      const body = await readBody(request, mailEnqueueSchema);
      return json(await enqueueMail(env, user, body), { status: 201 });
    }),
  },
  {
    method: "POST",
    path: "/mail/queue/process",
    handler: signedIn(async ({ env }, user) => {
      await requireOutreach(env, user);
      const result = await processMailQueue(env, { userId: user.id, ignoreSchedule: true });
      return json({ result });
    }),
  },
  {
    method: "POST",
    path: "/mail/queue/:id/cancel",
    handler: signedIn(async ({ env, params }, user) => {
      const id = parse(idSchema, params.id);
      return json({ item: await cancelQueueItem(env, user, id) });
    }),
  },
  {
    method: "POST",
    path: "/mail/queue/:id/retry",
    handler: signedIn(async ({ env, params }, user) => {
      await requireOutreach(env, user);
      const id = parse(idSchema, params.id);
      return json({ item: await retryQueueItem(env, user, id) });
    }),
  },
  {
    method: "POST",
    path: "/mail/queue/:id/replied",
    handler: signedIn(async ({ env, params }, user) => {
      const id = parse(idSchema, params.id);
      return json({ item: await markQueueItemReplied(env, user, id) });
    }),
  },
  {
    method: "GET",
    path: "/mail/suppression",
    handler: signedIn(async ({ env }, user) => json({ suppressionList: await listSuppression(env, user) })),
  },
  {
    method: "POST",
    path: "/mail/suppression",
    handler: signedIn(async ({ request, env }, user) => {
      const body = await readBody(request, mailSuppressionAddSchema);
      return json({ entry: await addSuppression(env, user, body.email, body.reason, body.source) }, { status: 201 });
    }),
  },
  {
    method: "DELETE",
    path: "/mail/suppression",
    handler: signedIn(async ({ request, env }, user) => {
      const email = new URL(request.url).searchParams.get("email") ?? "";
      const parsed = parse(mailSuppressionDeleteSchema, { email });
      await removeSuppression(env, user, parsed.email);
      return json({ removed: true });
    }),
  },
  {
    method: "GET",
    path: "/mail/unsubscribe/:token",
    handler: async ({ env, params }) => {
      const token = params.token ?? "";
      if (!token || token.length > 120) throw new HttpError(400, "invalid_token", "Invalid unsubscribe link.");
      const result = await unsubscribeByToken(env.DB, token);
      if (!result.unsubscribed) {
        return unsubscribePage(
          "Link not found",
          "This unsubscribe link is no longer valid or has already been removed.",
        );
      }
      return unsubscribePage(
        "You are unsubscribed",
        `${result.email} has been added to the suppression list and will not receive further scheduled follow-ups.`,
      );
    },
  },
  {
    method: "POST",
    path: "/mail/unsubscribe/:token",
    handler: async ({ env, params }) => {
      const token = params.token ?? "";
      if (!token || token.length > 120) throw new HttpError(400, "invalid_token", "Invalid unsubscribe link.");
      const result = await unsubscribeByToken(env.DB, token);
      if (!result.unsubscribed) throw new HttpError(404, "not_found", "Unsubscribe link not found.");
      return json({ unsubscribed: true, email: result.email });
    },
  },
];
