import type { CrmFieldMapping, CrmFieldMappingMap, CrmProviderId } from "@leadlens/shared";
import { cloneDefaultCrmMapping, CRM_PROVIDER_IDS } from "@leadlens/shared/crm";
import { crmFieldMappingMapSchema } from "@leadlens/shared/schemas";

export const CRM_MAPPINGS_STORAGE_KEY = "leadlens.crmMappings.v1";

export type AllCrmMappings = Record<CrmProviderId, CrmFieldMappingMap>;

export function defaultAllCrmMappings(): AllCrmMappings {
  return {
    salesforce: cloneDefaultCrmMapping("salesforce"),
    pipedrive: cloneDefaultCrmMapping("pipedrive"),
    hubspot: cloneDefaultCrmMapping("hubspot"),
    zoho: cloneDefaultCrmMapping("zoho"),
    sheets: cloneDefaultCrmMapping("sheets"),
  };
}

export function loadLocalCrmMappings(storage: Storage): AllCrmMappings {
  const base = defaultAllCrmMappings();
  let raw: string | null = null;
  try {
    raw = storage.getItem(CRM_MAPPINGS_STORAGE_KEY);
  } catch {
    return base;
  }
  if (!raw) return base;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return base;
    for (const provider of CRM_PROVIDER_IDS) {
      const candidate = parsed[provider];
      if (!candidate || typeof candidate !== "object") continue;
      const result = crmFieldMappingMapSchema.safeParse(candidate);
      if (result.success) base[provider] = result.data;
    }
  } catch {
    console.warn("Could not read saved CRM field mappings; using defaults.");
  }
  return base;
}

/** Providers whose mapping was saved while signed out, so the account does not have it yet. */
export function unsentCrmMappings(storage: Storage): CrmProviderId[] {
  try {
    const unsent = (JSON.parse(storage.getItem(CRM_MAPPINGS_STORAGE_KEY) ?? "{}") as { unsent?: unknown }).unsent;
    return Array.isArray(unsent) ? CRM_PROVIDER_IDS.filter((id) => unsent.includes(id)) : [];
  } catch {
    return [];
  }
}

export function saveLocalCrmMappings(
  storage: Storage,
  mappings: AllCrmMappings,
  unsent: readonly CrmProviderId[] = [],
): boolean {
  try {
    storage.setItem(CRM_MAPPINGS_STORAGE_KEY, JSON.stringify({ ...mappings, unsent }));
    return true;
  } catch (error) {
    console.warn("Could not persist CRM field mappings; keeping for this session only.", error);
    return false;
  }
}

/**
 * Takes over the account's mappings. One that was saved here while signed out goes to the account,
 * unless the account has its own. If that fails, it stays here and is sent the next time.
 */
export async function joinCrmMappings(
  storage: Storage,
  rows: readonly CrmFieldMapping[],
  send: (provider: CrmProviderId, mapping: CrmFieldMappingMap) => Promise<unknown>,
): Promise<AllCrmMappings> {
  const mappings = loadLocalCrmMappings(storage);
  const waiting = unsentCrmMappings(storage);
  const unsent: CrmProviderId[] = [];
  for (const { provider, mapping, isCustom } of rows) {
    if (!(provider in mappings)) continue;
    if (isCustom || !waiting.includes(provider)) mappings[provider] = mapping;
    else await send(provider, mappings[provider]).catch(() => unsent.push(provider));
  }
  saveLocalCrmMappings(storage, mappings, unsent);
  return mappings;
}
