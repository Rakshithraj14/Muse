import type { EnrichmentResult } from "@leadlens/shared";

export interface EnrichmentQuery {
  company?: string;
  website?: string;
  email?: string;
}

/** Provider interface for plugging in Clearbit, Apollo, People Data Labs, etc. */
export interface EnrichmentProvider {
  readonly name: string;
  enrich(query: EnrichmentQuery): Promise<EnrichmentResult>;
}

const FREE_EMAIL_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "outlook.com",
  "hotmail.com",
  "icloud.com",
  "proton.me",
  "protonmail.com",
  "live.com",
  "rediffmail.com",
]);

export function extractCompanyDomain(query: EnrichmentQuery): string | null {
  const rawWebsite = query.website?.trim();
  if (rawWebsite) {
    try {
      const url = new URL(/^https?:\/\//i.test(rawWebsite) ? rawWebsite : `https://${rawWebsite}`);
      const host = url.hostname.toLowerCase().replace(/^www\./, "");
      if (host.includes(".")) return host;
    } catch {
      // Ignore malformed website and fall back to email domain.
    }
  }
  const email = query.email?.trim().toLowerCase();
  if (email && email.includes("@")) {
    const domain = email.split("@").pop() ?? "";
    if (domain.includes(".") && !FREE_EMAIL_DOMAINS.has(domain)) return domain;
  }
  return null;
}

function titleFromDomain(domain: string): string {
  const first = domain.split(".")[0] ?? "";
  return first
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part[0]!.toUpperCase() + part.slice(1))
    .join(" ");
}

/**
 * Default stub implementation. Extracts clean domain/name hints only and never invents
 * unverified industry, revenue, or headcount data.
 */
export class StubEnrichmentProvider implements EnrichmentProvider {
  readonly name = "stub";

  async enrich(query: EnrichmentQuery): Promise<EnrichmentResult> {
    const domain = extractCompanyDomain(query);
    const companyName = query.company?.trim() || (domain ? titleFromDomain(domain) : null);
    return {
      domain,
      companyName,
      industry: null,
      sizeRange: null,
      location: null,
      summary: null,
      source: "stub",
    };
  }
}

let activeEnrichmentProvider: EnrichmentProvider | null = null;

export function setEnrichmentProvider(provider: EnrichmentProvider | null): void {
  activeEnrichmentProvider = provider;
}

export function getEnrichmentProvider(): EnrichmentProvider {
  return activeEnrichmentProvider ?? new StubEnrichmentProvider();
}
