import type { CrmFieldMappingMap, CrmProviderId } from "@leadlens/shared";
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

export function loadLocalCrmMappings(storage: Storage, key = CRM_MAPPINGS_STORAGE_KEY): AllCrmMappings {
  const base = defaultAllCrmMappings();
  let raw: string | null = null;
  try {
    raw = storage.getItem(key);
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

export function saveLocalCrmMappings(
  storage: Storage,
  mappings: AllCrmMappings,
  key = CRM_MAPPINGS_STORAGE_KEY,
): boolean {
  try {
    storage.setItem(key, JSON.stringify(mappings));
    return true;
  } catch (error) {
    console.warn("Could not persist CRM field mappings; keeping for this session only.", error);
    return false;
  }
}
