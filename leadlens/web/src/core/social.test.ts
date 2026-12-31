import { describe, expect, it } from "vitest";
import {
  canUseNativeShare,
  cardShareMessage,
  LEADLENS_SHARE_MESSAGE,
  LEADLENS_SHARE_TITLE,
  leadShareText,
  readSocialLinks,
  redditShareUrl,
  safeSocialUrl,
  telegramShareUrl,
  whatsappShareUrl,
} from "./social";

describe("share URL builders", () => {
  it("builds WhatsApp share links with percent-encoded text and URL", () => {
    const href = whatsappShareUrl("Check out LeadLens & save time", "https://example.com/app");
    expect(href).toBe(
      "https://wa.me/?text=Check%20out%20LeadLens%20%26%20save%20time%20https%3A%2F%2Fexample.com%2Fapp",
    );
  });

  it("handles WhatsApp text without a URL", () => {
    expect(whatsappShareUrl("Meera Nair\n+91 98450 12345")).toBe(
      "https://wa.me/?text=Meera%20Nair%0A%2B91%2098450%2012345",
    );
  });

  it("builds Telegram share links with URL and text", () => {
    const href = telegramShareUrl("My card", "https://example.com/c/asha-rao");
    expect(href).toBe(
      "https://t.me/share/url?url=https%3A%2F%2Fexample.com%2Fc%2Fasha-rao&text=My%20card",
    );
  });

  it("omits empty url from Telegram share links", () => {
    expect(telegramShareUrl("Meera Nair\n+91 98450 12345")).toBe(
      "https://t.me/share/url?text=Meera%20Nair%0A%2B91%2098450%2012345",
    );
  });

  it("builds Reddit submit links with url and title", () => {
    const href = redditShareUrl(LEADLENS_SHARE_TITLE, "https://example.com/");
    expect(href.startsWith("https://www.reddit.com/submit?")).toBe(true);
    expect(new URL(href).searchParams.get("url")).toBe("https://example.com/");
    expect(new URL(href).searchParams.get("title")).toBe(LEADLENS_SHARE_TITLE);
  });

  it("keeps share copy honest and free of em-dashes", () => {
    expect(LEADLENS_SHARE_TITLE).not.toContain("—");
    expect(LEADLENS_SHARE_MESSAGE).not.toContain("—");
    expect(LEADLENS_SHARE_MESSAGE).toMatch(/on your device/i);
    expect(LEADLENS_SHARE_MESSAGE).toMatch(/csv/i);
  });
});

describe("message formatters", () => {
  it("formats owner and visitor card share messages", () => {
    expect(cardShareMessage({ name: "Asha Rao", company: "Rao Looms", isOwner: true })).toMatch(
      /my digital visiting card/i,
    );
    expect(cardShareMessage({ name: "Asha Rao", company: "Rao Looms" })).toBe(
      "Asha Rao (Rao Looms): digital visiting card.",
    );
    expect(cardShareMessage({ name: "Asha Rao" })).toBe("Asha Rao: digital visiting card.");
    expect(cardShareMessage({})).toBe("Digital visiting card on LeadLens.");
  });

  it("formats lead contact details cleanly without duplicate company", () => {
    expect(
      leadShareText({
        name: "Meera Nair",
        company: "Northline Textiles",
        phone: "+91 98450 12345",
        email: "meera@northline.example",
        website: "northline.example",
      }),
    ).toBe("Meera Nair, Northline Textiles\n+91 98450 12345\nmeera@northline.example\nnorthline.example");

    expect(
      leadShareText({
        name: "Northline Textiles",
        company: "Northline Textiles",
        phone: "+91 98450 12345",
        email: "",
        website: "",
      }),
    ).toBe("Northline Textiles\n+91 98450 12345");
  });
});

describe("social profile links config", () => {
  it("returns empty array when no env URLs are configured", () => {
    expect(readSocialLinks({})).toEqual([]);
    expect(
      readSocialLinks({
        VITE_SOCIAL_WHATSAPP_URL: "",
        VITE_SOCIAL_TELEGRAM_URL: "   ",
        VITE_SOCIAL_REDDIT_URL: undefined,
      }),
    ).toEqual([]);
  });

  it("accepts only valid https URLs and rejects unsafe schemes", () => {
    expect(safeSocialUrl("http://example.com")).toBeNull();
    expect(safeSocialUrl("javascript:alert(1)")).toBeNull();
    expect(safeSocialUrl("data:text/html,hi")).toBeNull();
    expect(safeSocialUrl("not-a-url")).toBeNull();
    expect(safeSocialUrl("  https://example.com/channel  ")).toBe("https://example.com/channel");
  });

  it("returns only valid configured links in stable order", () => {
    const links = readSocialLinks({
      VITE_SOCIAL_REDDIT_URL: "https://reddit.com/r/example",
      VITE_SOCIAL_TELEGRAM_URL: "http://insecure.example/t",
      VITE_SOCIAL_WHATSAPP_URL: "https://whatsapp.com/channel/example",
    });
    expect(links).toEqual([
      { id: "whatsapp", label: "WhatsApp", href: "https://whatsapp.com/channel/example" },
      { id: "reddit", label: "Reddit", href: "https://reddit.com/r/example" },
    ]);
  });
});

describe("canUseNativeShare", () => {
  it("detects presence of navigator.share safely", () => {
    expect(canUseNativeShare({})).toBe(false);
    expect(canUseNativeShare({ share: () => Promise.resolve() })).toBe(true);
  });
});
