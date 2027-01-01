import type { Lead, LeadStatus } from "@leadlens/shared";

export type LeadScope = "active" | "favorites" | "archived";
export type LeadFilter = "all" | "phone" | "email" | "favorites" | "archived" | LeadStatus;

export function isArchived(lead: Lead): boolean {
  return Boolean(lead.archivedAt);
}

export function isFavorite(lead: Lead): boolean {
  return Boolean(lead.isFavorite);
}

function passes(lead: Lead, filter: LeadFilter): boolean {
  if (filter === "archived") return isArchived(lead);
  // All non-archived views exclude archived contacts by default.
  if (isArchived(lead)) return false;
  if (filter === "all") return true;
  if (filter === "favorites") return isFavorite(lead);
  return filter === "phone" || filter === "email" ? Boolean(lead[filter]) : lead.status === filter;
}

function matchesSearch(lead: Lead, search: string): boolean {
  const query = search.trim().toLowerCase();
  if (!query) return true;
  // "98450-123" should find "+91 98450 12345", so numbers are compared by digits alone.
  const digits = /^[+\d\s().-]+$/.test(query) ? query.replace(/\D/g, "") : "";
  if (digits && lead.phone.replace(/\D/g, "").includes(digits)) return true;
  const words = query.split(/\s+/);
  const text = [lead.name, lead.company, lead.phone, lead.email, lead.website, lead.notes]
    .join("\n")
    .toLowerCase();
  return words.every((word) => text.includes(word));
}

/** Leads that pass the filter and contain every word of the search. */
export function filterLeads(leads: readonly Lead[], search: string, filter: LeadFilter): Lead[] {
  return leads.filter((lead) => passes(lead, filter) && matchesSearch(lead, search));
}

/** Filters leads by scope tab (Active / Starred / Archived), optional secondary filter, and search. */
export function filterLeadsByScope(
  leads: readonly Lead[],
  search: string,
  scope: LeadScope,
  filter: Exclude<LeadFilter, "favorites" | "archived">,
): Lead[] {
  return leads.filter((lead) => {
    const archived = isArchived(lead);
    if (scope === "archived") {
      if (!archived) return false;
    } else {
      if (archived) return false;
      if (scope === "favorites" && !isFavorite(lead)) return false;
    }
    if (filter === "phone" || filter === "email") {
      if (!lead[filter]) return false;
    } else if (filter !== "all" && lead.status !== filter) {
      return false;
    }
    return matchesSearch(lead, search);
  });
}

/** What a lead still needs before it can be followed up both ways. */
export function missingContact(lead: Lead): string[] {
  return [!lead.phone && "No phone", !lead.email && "No email"].filter((label) => label !== false);
}
