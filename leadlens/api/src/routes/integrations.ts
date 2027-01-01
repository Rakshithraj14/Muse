import type { CrmFieldMapping, CrmFieldMappingMap, CrmProviderId } from "@leadlens/shared";
import { cloneDefaultCrmMapping, CRM_PROVIDER_IDS } from "@leadlens/shared/crm";
import { formatVoiceNotesContext } from "@leadlens/shared/messages";
import {
  crmFieldMappingMapSchema,
  crmFieldMappingSaveSchema,
  crmProviderSchema,
  crmPushSchema,
  enrichLeadSchema,
} from "@leadlens/shared/schemas";
import { signedIn } from "../auth/session";
import { HttpError, json, parse, readBody } from "../http";
import { getCrmAdapter, type CrmLeadRecord } from "../integrations/crm";
import { getEnrichmentProvider } from "../integrations/enrichment";
import type { Route } from "../router";
import { readVoiceNotes } from "./leads";

interface MappingRow {
  provider: CrmProviderId;
  mapping_json: string;
  updated_at: string;
}

interface RawCrmLeadRow extends Omit<CrmLeadRecord, "voiceContext"> {
  voiceNotes: string | null;
}

function safeParseMapping(
  provider: CrmProviderId,
  raw: string,
  userId: string,
): { mapping: CrmFieldMappingMap; valid: boolean } {
  try {
    const parsed = crmFieldMappingMapSchema.safeParse(JSON.parse(raw));
    if (parsed.success) return { mapping: parsed.data, valid: true };
  } catch {
    // Fall through to safe defaults.
  }
  console.warn(`Invalid crm_field_mappings row for user ${userId} / ${provider}; returning defaults.`);
  return { mapping: cloneDefaultCrmMapping(provider), valid: false };
}

async function listUserMappings(db: D1Database, userId: string): Promise<CrmFieldMapping[]> {
  const { results } = await db
    .prepare("SELECT provider, mapping_json, updated_at FROM crm_field_mappings WHERE user_id = ?1")
    .bind(userId)
    .all<MappingRow>();
  const byProvider = new Map(results.map((row) => [row.provider, row]));

  return CRM_PROVIDER_IDS.map((provider) => {
    const row = byProvider.get(provider);
    if (!row) {
      return {
        provider,
        mapping: cloneDefaultCrmMapping(provider),
        isCustom: false,
        updatedAt: null,
      };
    }
    const { mapping, valid } = safeParseMapping(provider, row.mapping_json, userId);
    return {
      provider,
      mapping,
      isCustom: valid,
      updatedAt: valid ? row.updated_at : null,
    };
  });
}

async function getSavedProviderMapping(
  db: D1Database,
  userId: string,
  provider: CrmProviderId,
): Promise<CrmFieldMappingMap | null> {
  const row = await db
    .prepare(
      "SELECT provider, mapping_json, updated_at FROM crm_field_mappings WHERE user_id = ?1 AND provider = ?2",
    )
    .bind(userId, provider)
    .first<MappingRow>();
  if (!row) return null;
  const { mapping, valid } = safeParseMapping(provider, row.mapping_json, userId);
  return valid ? mapping : null;
}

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
    method: "GET",
    path: "/integrations/crm/mappings",
    handler: signedIn(async ({ env }, user) => {
      return json({ mappings: await listUserMappings(env.DB, user.id) });
    }),
  },
  {
    method: "PUT",
    path: "/integrations/crm/mapping",
    handler: signedIn(async ({ request, env }, user) => {
      const { provider, mapping } = await readBody(request, crmFieldMappingSaveSchema);
      const updatedAt = new Date().toISOString();
      await env.DB.prepare(
        `INSERT INTO crm_field_mappings (user_id, provider, mapping_json, updated_at)
         VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT (user_id, provider) DO UPDATE SET
           mapping_json = excluded.mapping_json,
           updated_at = excluded.updated_at`,
      )
        .bind(user.id, provider, JSON.stringify(mapping), updatedAt)
        .run();
      return json({
        mapping: {
          provider,
          mapping,
          isCustom: true,
          updatedAt,
        } satisfies CrmFieldMapping,
      });
    }),
  },
  {
    method: "DELETE",
    path: "/integrations/crm/mapping/:provider",
    handler: signedIn(async ({ env, params }, user) => {
      const provider = parse(crmProviderSchema, params.provider);
      await env.DB.prepare(
        "DELETE FROM crm_field_mappings WHERE user_id = ?1 AND provider = ?2",
      )
        .bind(user.id, provider)
        .run();
      return json({
        mapping: {
          provider,
          mapping: cloneDefaultCrmMapping(provider),
          isCustom: false,
          updatedAt: null,
        } satisfies CrmFieldMapping,
      });
    }),
  },
  {
    method: "POST",
    path: "/integrations/crm/push",
    handler: signedIn(async ({ request, env }, user) => {
      const { provider, leadIds, mapping: requestMapping } = await readBody(request, crmPushSchema);
      const uniqueIds = [...new Set(leadIds)];
      // One value for all ids, as D1 takes at most 100 values in a query.
      const { results } = await env.DB.prepare(
        `SELECT l.id, l.name, l.phone, l.email, l.company, l.website, l.notes, l.status,
                l.score_rating AS scoreRating, l.voice_notes AS voiceNotes,
                l.created_at AS createdAt, e.name AS eventName
         FROM leads l
         LEFT JOIN events e ON e.user_id = l.user_id AND e.id = l.event_id AND e.deleted_at IS NULL
         WHERE l.user_id = ?1 AND l.deleted_at IS NULL AND l.id IN (SELECT value FROM json_each(?2))`,
      )
        .bind(user.id, JSON.stringify(uniqueIds))
        .all<RawCrmLeadRow>();

      const leads: CrmLeadRecord[] = results.map(({ voiceNotes, ...lead }) => ({
        ...lead,
        voiceContext: formatVoiceNotesContext(readVoiceNotes(voiceNotes, lead.id)),
      }));

      const foundIds = new Set(leads.map((r) => r.id));
      const missingCount = uniqueIds.filter((id) => !foundIds.has(id)).length;
      if (missingCount > 0) {
        console.warn(`CRM push skipped ${missingCount} missing or deleted lead(s) for user ${user.id}.`);
      }

      const activeMapping = 
        requestMapping ??
        (await getSavedProviderMapping(env.DB, user.id, provider)) ??
        cloneDefaultCrmMapping(provider);
      const adapter = getCrmAdapter(provider);
      try {
        const result = await adapter.push(leads, activeMapping);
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
