import { crmPushSchema, enrichLeadSchema } from "@leadlens/shared/schemas";
import { signedIn } from "../auth/session";
import { HttpError, json, readBody } from "../http";
import { getCrmAdapter, type CrmLeadRecord } from "../integrations/crm";
import { getEnrichmentProvider } from "../integrations/enrichment";
import type { Route } from "../router";

export const integrationRoutes: Route[] = [
  {
    method: "POST",
    path: "/integrations/enrich",
    handler: signedIn(async ({ request }) => {
      const input = await readBody(request, enrichLeadSchema);
      try {
        const enrichment = await getEnrichmentProvider().enrich(input);
        return json({ enrichment });
      } catch (error) {
        console.error("Enrichment provider failed.", error);
        throw new HttpError(503, "enrichment_unavailable", "Company lookup is temporarily unavailable.");
      }
    }),
  },
  {
    method: "POST",
    path: "/integrations/crm/push",
    handler: signedIn(async ({ request, env }, user) => {
      const { provider, leadIds } = await readBody(request, crmPushSchema);
      const uniqueIds = [...new Set(leadIds)];
      // One value for all ids, as D1 takes at most 100 values in a query.
      const { results } = await env.DB.prepare(
        `SELECT l.id, l.name, l.phone, l.email, l.company, l.website, l.notes, l.status,
                l.created_at AS createdAt, e.name AS eventName
         FROM leads l
         LEFT JOIN events e ON e.user_id = l.user_id AND e.id = l.event_id AND e.deleted_at IS NULL
         WHERE l.user_id = ?1 AND l.deleted_at IS NULL AND l.id IN (SELECT value FROM json_each(?2))`,
      )
        .bind(user.id, JSON.stringify(uniqueIds))
        .all<CrmLeadRecord>();

      const foundIds = new Set(results.map((r) => r.id));
      const missingCount = uniqueIds.filter((id) => !foundIds.has(id)).length;
      if (missingCount > 0) {
        console.warn(`CRM push skipped ${missingCount} missing or deleted lead(s) for user ${user.id}.`);
      }

      const adapter = getCrmAdapter(provider);
      try {
        const result = await adapter.push(results);
        const missingRecords = uniqueIds
          .filter((id) => !foundIds.has(id))
          .map((leadId) => ({ leadId, externalId: "", status: "skipped" as const }));
        return json({
          result: {
            ...result,
            skipped: result.skipped + missingRecords.length,
            records: [...result.records, ...missingRecords],
          },
        });
      } catch (error) {
        console.error(`CRM push to ${provider} failed.`, error);
        throw new HttpError(503, "crm_unavailable", `Could not push leads to ${provider} right now.`);
      }
    }),
  },
];
