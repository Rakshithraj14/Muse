import type { Lead } from "@leadlens/shared";
import { describe, expect, it } from "vitest";
import { getLeadScore } from "./lead-score";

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
      scoreProfileHash: "0123456789abcdef",
    };
    expect(getLeadScore(scored)).toEqual({
      rating: "cold",
      points: 0,
      why: "Outside target market.",
      pitch: "Keep in touch.",
      profileHash: "0123456789abcdef",
    });
  });
});
