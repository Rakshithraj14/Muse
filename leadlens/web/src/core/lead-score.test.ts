import type { Lead } from "@leadlens/shared";
import { companyProfileFingerprint } from "@leadlens/shared/schemas";
import { describe, expect, it } from "vitest";
import {
  describeScoreLeadError,
  getLeadScore,
  isScoreStale,
  profileHashOf,
} from "./lead-score";
import { ApiError, NetworkError } from "./sync/api-client";

const PROFILE_A = { company: "Rao Looms", offering: "Weaving machines", idealCustomer: "Textile mills" };
const PROFILE_B = { company: "Rao Looms", offering: "Cotton yarn", idealCustomer: "Apparel brands" };

const baseLead: Lead = {
  id: "00000000000000000000000000000001",
  name: "Meera Nair",
  phone: "+91 98450 12345",
  email: "meera@northline.in",
  company: "Northline Textiles",
  website: "www.northline.in",
  notes: "",
  status: "follow-up",
  eventId: null,
  createdAt: "2026-12-01T09:00:00.000Z",
  updatedAt: "2026-12-01T09:00:00.000Z",
  workspaceId: null,
  scannedBy: null,
};

describe("lead-score helpers", () => {
  it("returns null for unscored or incomplete score fields", () => {
    expect(getLeadScore(baseLead)).toBeNull();
    expect(getLeadScore({ ...baseLead, scoreRating: "hot", scorePoints: 82 })).toBeNull();
  });

  it("extracts a complete score including points=0", () => {
    const scored: Lead = {
      ...baseLead,
      scoreRating: "cold",
      scorePoints: 0,
      scoreWhy: "Outside target market.",
      scorePitch: "Keep in touch.",
      scoreProfileHash: companyProfileFingerprint(PROFILE_A),
    };
    expect(getLeadScore(scored)).toEqual({
      rating: "cold",
      points: 0,
      why: "Outside target market.",
      pitch: "Keep in touch.",
      profileHash: companyProfileFingerprint(PROFILE_A),
    });
  });

  it("detects when the company profile changed since scoring", () => {
    const hashA = profileHashOf(PROFILE_A)!;
    const hashB = profileHashOf(PROFILE_B)!;
    const scored: Lead = {
      ...baseLead,
      scoreRating: "hot",
      scorePoints: 85,
      scoreWhy: "Strong fit.",
      scorePitch: "Book a demo.",
      scoreProfileHash: hashA,
    };

    expect(isScoreStale(baseLead, hashA)).toBe(false);
    expect(isScoreStale(scored, hashA)).toBe(false);
    expect(isScoreStale(scored, profileHashOf({ ...PROFILE_A, company: " Rao Looms " }))).toBe(false);
    expect(isScoreStale(scored, hashB)).toBe(true);
    expect(isScoreStale({ ...scored, scoreProfileHash: null }, hashA)).toBe(true);
    expect(isScoreStale(scored, null)).toBe(false);
  });

  it("maps API and network errors to clear user-facing actions", () => {
    expect(describeScoreLeadError(new ApiError(402, "plan_required", "Paid only."))).toEqual({
      message: "Paid only.",
      action: "plans",
    });
    expect(describeScoreLeadError(new ApiError(402, "scan_limit_reached", "Limit hit."))).toEqual({
      message: "Limit hit.",
      action: "plans",
    });
    expect(describeScoreLeadError(new ApiError(422, "profile_required", "Save your company profile."))).toEqual({
      message: "Save your company profile.",
      action: "settings",
    });
    expect(describeScoreLeadError(new ApiError(502, "ai_bad_answer", "Bad AI output."))).toEqual({
      message: "Bad AI output.",
      action: null,
    });
    expect(describeScoreLeadError(new ApiError(503, "ai_unavailable", "AI down."))).toEqual({
      message: "AI down.",
      action: null,
    });
    expect(describeScoreLeadError(new NetworkError("offline")).action).toBeNull();
    expect(describeScoreLeadError(new NetworkError("offline")).message).toMatch(/connection/i);
  });
});
