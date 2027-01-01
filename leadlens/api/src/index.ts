import { withCors } from "./cors";
import { errorResponse, HttpError } from "./http";
import { handleRequest, type Env, type Route } from "./router";
import { accountRoutes } from "./routes/account";
import { analyticsRoutes } from "./routes/analytics";
import { authRoutes } from "./routes/auth";
import { billingRoutes } from "./routes/billing";
import { cardRoutes } from "./routes/cards";
import { eventRoutes } from "./routes/events";
import { healthRoutes } from "./routes/health";
import { integrationRoutes } from "./routes/integrations";
import { leadRoutes } from "./routes/leads";
import { mailRoutes } from "./routes/mail";
import { messageRoutes } from "./routes/messages";
import { photoRoutes } from "./routes/photos";
import { planRoutes } from "./routes/plans";
import { pushRoutes } from "./routes/push";
import { reminderRoutes } from "./routes/reminders";
import { scanRoutes } from "./routes/scan";
import { scoringRoutes } from "./routes/scoring";
import { sequenceRoutes } from "./routes/sequences";
import { workspaceRoutes } from "./routes/workspaces";
import { processMailQueue } from "./mail/queue";

const routes: Route[] = [
  ...healthRoutes,
  ...authRoutes,
  ...accountRoutes,
  ...leadRoutes,
  ...photoRoutes,
  ...eventRoutes,
  ...reminderRoutes,
  ...pushRoutes,
  ...planRoutes,
  ...billingRoutes,
  ...scanRoutes,
  ...scoringRoutes,
  ...messageRoutes,
  ...cardRoutes,
  ...mailRoutes,
  ...sequenceRoutes,
  ...workspaceRoutes,
  ...integrationRoutes,
  ...analyticsRoutes,
];

export default {
  async fetch(request, env): Promise<Response> {
    return withCors(request, env, await respond(request, env));
  },
  async scheduled(_controller, env, ctx): Promise<void> {
    ctx.waitUntil(
      processMailQueue(env).then((summary) => {
        if (
          summary.sent ||
          summary.retried ||
          summary.failed ||
          summary.tokenRevoked ||
          summary.quotaHit ||
          summary.stoppedOnReply
        ) {
          console.log("Scheduled mail run:", JSON.stringify(summary));
        }
      }),
    );
  },
} satisfies ExportedHandler<Env>;

async function respond(request: Request, env: Env): Promise<Response> {
  if (request.method === "OPTIONS") return new Response(null, { status: 204 });
  try {
    return await handleRequest(routes, request, env);
  } catch (error) {
    if (error instanceof HttpError) return error.toResponse();
    console.error(error);
    if (isDatabaseOutage(error)) {
      return errorResponse(503, "database_unavailable", "Please try again shortly.", {
        "Retry-After": "5",
      });
    }
    return errorResponse(500, "internal_error", "Something went wrong.");
  }
}

/**
 * D1 is unreachable or overloaded, as opposed to a mistake in a query. The D1 client marks
 * its errors with a prefix, except when its own connection breaks.
 */
function isDatabaseOutage(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (/SQLITE_(ERROR|CONSTRAINT|MISMATCH)|D1_TYPE_ERROR/.test(error.message)) return false;
  return (
    error.message.startsWith("D1_") ||
    /network connection lost|internal error|object to be reset|overloaded/i.test(error.message) ||
    ("retryable" in error && error.retryable === true)
  );
}
