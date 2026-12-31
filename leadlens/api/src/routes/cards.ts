import { cardLeadSchema, cardSchema } from "@leadlens/shared/schemas";
import { signedIn } from "../auth/session";
import { renderCardOgHtml, renderMissingCardHtml } from "../cards/og-html";
import { deleteCard, findCard, findPublicCard, saveCard } from "../cards/store";
import { saveVisitorLead } from "../cards/visitor-lead";
import { HttpError, json, readBody } from "../http";
import type { Route } from "../router";

export const cardRoutes: Route[] = [
  {
    method: "GET",
    path: "/card",
    handler: signedIn(async ({ env }, user) => json({ card: await findCard(env.DB, user.id) })),
  },
  {
    // Creating and changing need a paid plan. A card that exists stays up without one, because
    // its QR code may be printed, and it can still be read and deleted.
    method: "PUT",
    path: "/card",
    handler: signedIn(async ({ request, env }, user) => {
      if (user.plan === "free") {
        throw new HttpError(402, "plan_required", "The visiting card is part of the paid plans.");
      }
      return json({ card: await saveCard(env.DB, user.id, await readBody(request, cardSchema)) });
    }),
  },
  {
    method: "DELETE",
    path: "/card",
    handler: signedIn(async ({ env }, user) => {
      await deleteCard(env.DB, user.id);
      return json({ card: null });
    }),
  },
  {
    // HTML document with Open Graph / Twitter metadata for link previews (WhatsApp, LinkedIn, etc.).
    method: "GET",
    path: "/c/:slug",
    handler: async ({ request, env, params }) => {
      const slug = (params.slug ?? "").toLowerCase();
      const found = await findPublicCard(env.DB, slug);
      if (!found) {
        return new Response(renderMissingCardHtml(), {
          status: 404,
          headers: { "Content-Type": "text/html; charset=utf-8" },
        });
      }
      const canonical = new URL(`/c/${encodeURIComponent(found.card.slug)}`, request.url).toString();
      return new Response(renderCardOgHtml(found.card, canonical), {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    },
  },
  {
    method: "GET",
    path: "/public/cards/:slug",
    handler: async ({ env, params }) => {
      const found = await findPublicCard(env.DB, params.slug!);
      if (!found) throw cardNotFound();
      return json(found.card);
    },
  },
  {
    method: "POST",
    path: "/public/cards/:slug/leads",
    handler: async ({ request, env, params }) => {
      const input = await readBody(request, cardLeadSchema);
      const found = await findPublicCard(env.DB, params.slug!);
      if (!found) throw cardNotFound();
      if (!found.card.leadForm) throw new HttpError(403, "form_closed", "This card does not take details.");
      await saveVisitorLead(env, {
        ownerId: found.ownerId,
        slug: found.card.slug,
        // Set by Cloudflare; a visitor cannot choose it.
        address: request.headers.get("CF-Connecting-IP"),
        input,
      });
      return json({ received: true }, { status: 201 });
    },
  },
];

function cardNotFound(): HttpError {
  return new HttpError(404, "card_not_found", "There is no card at this address.");
}
