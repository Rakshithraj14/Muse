import type { CompanyProfile, CompanyProfileDraft } from "@leadlens/shared";
import { companyProfileLookupSchema } from "@leadlens/shared/schemas";
import { describe, expect, it, vi } from "vitest";
import {
  applyCompanyProfileDraft,
  companyProfileDraftNote,
  describeProfileLookupError,
  quotaUsageSummary,
  UNKNOWN_COMPANY_NOTE,
} from "./company-profile-draft";
import { ApiClient, ApiError, NetworkError } from "./sync/api-client";

const KNOWN: CompanyProfileDraft = {
  company: "Stripe",
  what_they_sell: "Online payment infrastructure and billing APIs.",
  ideal_customer: "SaaS founders and e-commerce finance leads.",
  industries: ["Fintech", "Payments"],
  confidence: "high",
  notes: "Review before saving.",
};

const UNKNOWN: CompanyProfileDraft = {
  company: "Unknown Co 99",
  what_they_sell: "",
  ideal_customer: "",
  industries: [],
  confidence: "low",
  notes: "",
};

describe("applyCompanyProfileDraft", () => {
  it("populates empty fields from a high-confidence draft", () => {
    const empty: CompanyProfile = { company: "stripe", offering: "", idealCustomer: "" };
    expect(applyCompanyProfileDraft(empty, KNOWN)).toEqual({
      company: "Stripe",
      offering: KNOWN.what_they_sell,
      idealCustomer: KNOWN.ideal_customer,
    });
  });

  it("never erases existing user edits when the AI leaves uncertain fields blank", () => {
    const existing: CompanyProfile = {
      company: "Unknown Co 99",
      offering: "Handloom textiles",
      idealCustomer: "Boutique apparel buyers",
    };
    expect(applyCompanyProfileDraft(existing, UNKNOWN)).toEqual(existing);
  });
});

describe("companyProfileDraftNote", () => {
  it("returns trimmed notes when provided", () => {
    expect(companyProfileDraftNote(KNOWN)).toBe("Review before saving.");
  });

  it("falls back to an honest uncertainty note for low-confidence drafts", () => {
    expect(companyProfileDraftNote(UNKNOWN)).toBe(UNKNOWN_COMPANY_NOTE);
  });
});

describe("quotaUsageSummary", () => {
  const proQuota = { used: 0, limit: 200, resetsAt: "2027-02-01T00:00:00.000Z" };

  it("uses the live subscription plan when the cached session plan is stale", () => {
    expect(quotaUsageSummary(proQuota, "pro", "free")).toBe("0 used this month on the pro plan.");
    expect(quotaUsageSummary({ ...proQuota, used: 5, limit: 1000 }, "team", "pro")).toBe(
      "5 used this month on the team plan.",
    );
  });

  it("omits a stale free-plan label when quota is paid and live plan is unavailable", () => {
    expect(quotaUsageSummary(proQuota, null, "free")).toBe("0 used this month.");
  });

  it("falls back to a non-free session plan or omits when unknown", () => {
    expect(quotaUsageSummary({ ...proQuota, used: 4 }, null, "pro")).toBe(
      "4 used this month on the pro plan.",
    );
    expect(quotaUsageSummary({ ...proQuota, used: 4 }, null, null)).toBe("4 used this month.");
  });

  it("labels shared team quota pools clearly", () => {
    expect(
      quotaUsageSummary({ ...proQuota, used: 12, limit: 1000, shared: true, teamName: "Expo" }, "free", "free"),
    ).toBe("12 used this month from the Expo team pool.");
    expect(
      quotaUsageSummary({ ...proQuota, used: 3, limit: 1000, shared: true }, null, "free"),
    ).toBe("3 used this month from your team's shared pool.");
  });
});

describe("describeProfileLookupError", () => {
  it("surfaces plans link for 402 quota and plan errors", () => {
    expect(describeProfileLookupError(new ApiError(402, "plan_required", "Paid only."))).toEqual({
      message: "Paid only.",
      showPlansLink: true,
    });
    expect(describeProfileLookupError(new ApiError(402, "scan_limit_reached", "Limit reached."))).toEqual({
      message: "Limit reached.",
      showPlansLink: true,
    });
  });

  it("formats rate limit wait duration in minutes when Retry-After exceeds 60s", () => {
    const res = describeProfileLookupError(new ApiError(429, "rate_limited", "Slow down.", null, 180_000));
    expect(res.showPlansLink).toBe(false);
    expect(res.message).toContain("3 minutes");
  });

  it("explains malformed responses, network failures, and unexpected errors", () => {
    expect(describeProfileLookupError(new ApiError(502, "ai_bad_answer", "Bad.")).message).toContain("unusable");
    expect(describeProfileLookupError(new NetworkError("offline")).message).toContain("connection");
    expect(describeProfileLookupError(new Error("boom")).message).toContain("manually");
  });
});

describe("ApiClient.fetchCompanyProfile", () => {
  it("posts company name with bearer token and validates draft response with Zod", async () => {
    const quota = { used: 1, limit: 200, resetsAt: "2027-02-01T00:00:00.000Z" };
    const fetcher = vi.fn(async () => Response.json({ draft: KNOWN, quota }));
    const client = new ApiClient("https://api.example.com", fetcher as unknown as typeof fetch);

    const result = await client.fetchCompanyProfile("tok", "Stripe");
    expect(result).toEqual({ draft: KNOWN, quota });
    expect(fetcher).toHaveBeenCalledTimes(1);
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.example.com/ai/company-profile");
    expect(init.method).toBe("POST");
    expect(init.body).toBe(JSON.stringify({ company: "Stripe" }));
    expect(new Headers(init.headers).get("Authorization")).toBe("Bearer tok");
  });

  it("includes optional website when provided and omits it when blank", async () => {
    const quota = { used: 1, limit: 200, resetsAt: "2027-02-01T00:00:00.000Z" };
    const fetcher = vi.fn(async () => Response.json({ draft: KNOWN, quota }));
    const client = new ApiClient("https://api.example.com", fetcher as unknown as typeof fetch);

    await client.fetchCompanyProfile("tok", "GPU.net", "https://www.gpu.net/");
    await client.fetchCompanyProfile("tok", "GPU.net", "");

    expect(JSON.parse((fetcher.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)).toEqual({
      company: "GPU.net",
      website: "https://www.gpu.net/",
    });
    expect(JSON.parse((fetcher.mock.calls[1] as unknown as [string, RequestInit])[1].body as string)).toEqual({
      company: "GPU.net",
    });
  });

  it("rejects malformed draft payloads with NetworkError", async () => {
    const quota = { used: 0, limit: 200, resetsAt: "2027-02-01T00:00:00.000Z" };
    const fetcher = vi.fn(async () => Response.json({ draft: { company: "Stripe", confidence: "maybe" }, quota }));
    const client = new ApiClient("https://api.example.com", fetcher as unknown as typeof fetch);

    await expect(client.fetchCompanyProfile("tok", "Stripe")).rejects.toBeInstanceOf(NetworkError);
  });
});

describe("companyProfileLookupSchema website validation", () => {
  it("accepts omitted, blank, and valid https:// URLs", () => {
    expect(companyProfileLookupSchema.parse({ company: "GPU.net" })).toEqual({ company: "GPU.net" });
    expect(companyProfileLookupSchema.parse({ company: "GPU.net", website: "   " })).toEqual({
      company: "GPU.net",
      website: undefined,
    });
    expect(companyProfileLookupSchema.parse({ company: "GPU.net", website: "https://www.gpu.net/" })).toEqual({
      company: "GPU.net",
      website: "https://www.gpu.net/",
    });
  });

  it.each(["http://www.gpu.net/", "www.gpu.net", "not-a-url", "https://user:pass@gpu.net/", "https://gpu.net:8443/"])(
    "rejects invalid website URL %s",
    (website) => {
      const parsed = companyProfileLookupSchema.safeParse({ company: "GPU.net", website });
      expect(parsed.success).toBe(false);
      if (!parsed.success) expect(parsed.error.issues[0]?.path).toEqual(["website"]);
    },
  );
});
