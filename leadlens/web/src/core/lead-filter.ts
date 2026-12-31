import type { Lead, LeadStatus } from "@leadlens/shared";

export type LeadFilter = "all" | "phone" | "email" | LeadStatus;

function passes(lead: Lead, filter: LeadFilter): boolean {
  if (filter === "all") return true;
  return filter === "phone" || filter === "email" ? Boolean(lead[filter]) : lead.status === filter;
}

/** Leads that pass the filter and contain every word of the search. */
export function filterLeads(leads: readonly Lead[], search: string, filter: LeadFilter): Lead[] {
  const query = search.trim().toLowerCase();
  // "98450-123" should find "+91 98450 12345", so numbers are compared by digits alone.
  const digits = /^[+\d\s().-]+$/.test(query) ? query.replace(/\D/g, "") : "";
  const words = query.split(/\s+/);

  return leads.filter((lead) => {
    if (!passes(lead, filter)) return false;
    if (digits && lead.phone.replace(/\D/g, "").includes(digits)) return true;
    const text = [lead.name, lead.company, lead.phone, lead.email, lead.website, lead.notes]
      .join("\n")
      .toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

/** What a lead still needs before it can be followed up both ways. */
export function missingContact(lead: Lead): string[] {
  return [!lead.phone && "No phone", !lead.email && "No email"].filter((label) => label !== false);
}
