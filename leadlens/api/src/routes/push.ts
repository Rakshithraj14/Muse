import type { PushStatus, PushSubscriptionInfo } from "@leadlens/shared";
import { pushSubscriptionSchema, pushUnsubscribeSchema } from "@leadlens/shared/schemas";
import { parseAndCheckWebsiteUrl } from "../ai/website-fetch";
import { signedIn } from "../auth/session";
import { HttpError, json, parse, readBody } from "../http";
import type { Env, Route } from "../router";

interface PushRow {
  id: string;
  endpoint: string;
  user_agent: string;
  created_at: string;
  updated_at: string;
}

function isVapidConfigured(env: Env): boolean {
  return Boolean(env.VAPID_PUBLIC_KEY?.trim() && env.VAPID_PRIVATE_KEY?.trim());
}

function endpointHostOf(endpoint: string): string {
  try {
    return new URL(endpoint).host;
  } catch {
    return "unknown";
  }
}

/**
 * The API will call this address itself once sending is on, so it may not name a private one. A name
 * can still resolve to one later: whatever sends must also refuse redirects.
 */
function requirePublicEndpoint(endpoint: string): void {
  try {
    parseAndCheckWebsiteUrl(endpoint);
  } catch {
    throw new HttpError(400, "invalid_endpoint", "This push endpoint is not a public address.");
  }
}

function toInfo(row: PushRow): PushSubscriptionInfo {
  return {
    id: row.id,
    endpointHost: endpointHostOf(row.endpoint),
    userAgent: row.user_agent,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function randomId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export const pushRoutes: Route[] = [
  {
    method: "GET",
    path: "/push/status",
    handler: signedIn(async ({ env }, user) => {
      const row = await env.DB.prepare("SELECT COUNT(*) AS count FROM push_subscriptions WHERE user_id = ?1")
        .bind(user.id)
        .first<{ count: number }>();
      const configured = isVapidConfigured(env);
      const status: PushStatus = {
        configured,
        vapidPublicKey: configured ? env.VAPID_PUBLIC_KEY!.trim() : null,
        subscriptionCount: Number(row?.count ?? 0),
      };
      return json(status);
    }),
  },
  {
    method: "GET",
    path: "/push/subscriptions",
    handler: signedIn(async ({ env }, user) => {
      const { results } = await env.DB.prepare(
        `SELECT id, endpoint, user_agent, created_at, updated_at
         FROM push_subscriptions
         WHERE user_id = ?1
         ORDER BY updated_at DESC, id DESC`,
      )
        .bind(user.id)
        .all<PushRow>();
      return json({ subscriptions: results.map(toInfo), configured: isVapidConfigured(env) });
    }),
  },
  {
    method: "POST",
    path: "/push/subscriptions",
    handler: signedIn(async ({ request, env }, user) => {
      const input = await readBody(request, pushSubscriptionSchema);
      requirePublicEndpoint(input.endpoint);
      const now = new Date().toISOString();
      const row = await env.DB.prepare(
        `INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, user_agent, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)
         ON CONFLICT (endpoint) DO UPDATE SET
           user_id = excluded.user_id,
           p256dh = excluded.p256dh,
           auth = excluded.auth,
           user_agent = excluded.user_agent,
           updated_at = excluded.updated_at
         RETURNING id, endpoint, user_agent, created_at, updated_at`,
      )
        .bind(
          randomId(),
          user.id,
          input.endpoint,
          input.keys.p256dh,
          input.keys.auth,
          input.userAgent ?? "",
          now,
        )
        .first<PushRow>();

      if (!row) {
        throw new HttpError(500, "internal_error", "Could not store push subscription.");
      }
      return json({
        subscription: toInfo(row),
        configured: isVapidConfigured(env),
      });
    }),
  },
  {
    method: "DELETE",
    path: "/push/subscriptions",
    handler: signedIn(async ({ request, env }, user) => {
      const queryEndpoint = new URL(request.url).searchParams.get("endpoint");
      const { endpoint } = queryEndpoint
        ? parse(pushUnsubscribeSchema, { endpoint: queryEndpoint })
        : await readBody(request, pushUnsubscribeSchema);

      const deleted = await env.DB.prepare(
        "DELETE FROM push_subscriptions WHERE user_id = ?1 AND endpoint = ?2 RETURNING id",
      )
        .bind(user.id, endpoint)
        .first<{ id: string }>();

      return json({ deleted: Boolean(deleted) });
    }),
  },
  {
    method: "POST",
    path: "/push/test",
    handler: signedIn(async ({ env }) => {
      if (!isVapidConfigured(env)) {
        throw new HttpError(
          503,
          "push_not_configured",
          "Web push sending is not enabled yet. Configure VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY to send notifications.",
        );
      }
      throw new HttpError(
        501,
        "push_sender_pending",
        "Web push delivery is not implemented yet. Subscriptions are stored for when sending is turned on.",
      );
    }),
  },
];
