import type { CompanyProfile, CompanyProfileDraft } from "@leadlens/shared";
import { describe, expect, it, vi } from "vitest";
import {
  applyCompanyProfileDraft,
  companyProfileDraftNote,
  describeProfileLookupError,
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

  it("rejects malformed draft payloads with NetworkError", async () => {
    const quota = { used: 0, limit: 200, resetsAt: "2027-02-01T00:00:00.000Z" };
    const fetcher = vi.fn(async () => Response.json({ draft: { company: "Stripe", confidence: "maybe" }, quota }));
    const client = new ApiClient("https://api.example.com", fetcher as unknown as typeof fetch);

    await expect(client.fetchCompanyProfile("tok", "Stripe")).rejects.toBeInstanceOf(NetworkError);
  });
});
