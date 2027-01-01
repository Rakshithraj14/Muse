import { describe, expect, it } from "vitest";
import {
  buildLocalMailPreview,
  emptyMailOverview,
  readGmailOAuthReturn,
} from "./scheduled-mail";

describe("scheduled mail web helpers", () => {
  it("renders Cold preview with website, WhatsApp, Calendly links, unsubscribe line, and Outlook/mailto fallbacks", () => {
    const overview = emptyMailOverview();
    const settings = {
      ...overview.settings,
      links: {
        website: "https://leadlens.example",
        whatsapp: "https://wa.me/919845012345",
        calendly: "https://calendly.com/asha/15min",
      },
    };
    const preview = buildLocalMailPreview({
      lead: null,
      events: [],
      rating: "cold",
      settings,
      templates: overview.templates,
      senderName: "Asha",
    });

    expect(preview.body).toContain("https://leadlens.example");
    expect(preview.body).toContain("https://wa.me/919845012345");
    expect(preview.body).toContain("https://calendly.com/asha/15min");
    expect(preview.body).toContain("unsubscribe");
    expect(preview.mailtoUrl).toMatch(/^mailto:meera@northlinetextiles\.example\?/);
    expect(preview.outlookUrl).toMatch(/^https:\/\/outlook\.office\.com\/mail\/deeplink\/compose\?/);
    expect(preview.body).not.toContain("—");
  });

  it("renders Warm personalised and Hot strong meeting ask templates without duplicates", () => {
    const overview = emptyMailOverview();
    const warm = buildLocalMailPreview({
      lead: null,
      events: [],
      rating: "warm",
      settings: overview.settings,
      templates: overview.templates,
      senderName: "Asha",
    });
    const hot = buildLocalMailPreview({
      lead: null,
      events: [],
      rating: "hot",
      settings: overview.settings,
      templates: overview.templates,
      senderName: "Asha",
    });

    expect(warm.body).toContain("Northline Textiles");
    expect(hot.body).toContain("15 minutes");
    expect(warm.body.split("unsubscribe").length).toBe(2);
    expect(hot.body.split("unsubscribe").length).toBe(2);
  });

  it("parses Google OAuth callback state safely and rejects mismatched CSRF states", () => {
    expect(readGmailOAuthReturn("?code=abc&state=st1", "st1")).toEqual({
      code: "abc",
      state: "st1",
    });
    expect(readGmailOAuthReturn("?code=abc&state=wrong", "st1")).toBeNull();
    expect(readGmailOAuthReturn("?code=abc&state=st1", null)).toBeNull();
    expect(readGmailOAuthReturn("?error=access_denied&state=st1", "st1")).toEqual({
      code: "",
      state: "st1",
      error: "access_denied",
    });
    expect(readGmailOAuthReturn("?code=abc", "st1")).toBeNull();
  });
});
