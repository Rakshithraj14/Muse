import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ShareBar } from "./components/ShareBar";
import { SocialLinks } from "./components/SocialLinks";
import { LEADLENS_SHARE_MESSAGE, LEADLENS_SHARE_TITLE } from "./core/social";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ShareBar markup", () => {
  it("renders WhatsApp, Telegram, Reddit, and Copy link without native Share when unsupported", () => {
    vi.stubGlobal("navigator", {});
    const html = renderToStaticMarkup(
      createElement(ShareBar, {
        title: LEADLENS_SHARE_TITLE,
        message: LEADLENS_SHARE_MESSAGE,
        url: "https://example.com/",
        includeReddit: true,
      }),
    );

    expect(html).toContain("https://wa.me/?text=");
    expect(html).toContain("https://t.me/share/url?");
    expect(html).toContain("https://www.reddit.com/submit?");
    expect(html).toContain("Copy link");
    expect(html).not.toContain(">Share<");
    expect(html).not.toContain("—");
  });

  it("omits Reddit for card and lead shares and shows native Share when available", () => {
    vi.stubGlobal("navigator", { share: vi.fn() });
    const html = renderToStaticMarkup(
      createElement(ShareBar, {
        title: "Asha Rao, Rao Textiles",
        message: "Here is my digital visiting card.",
        url: "https://example.com/c/asha-rao",
        compact: true,
        onDarkCard: true,
      }),
    );

    expect(html).toContain("https://wa.me/?text=");
    expect(html).toContain("https://t.me/share/url?");
    expect(html).not.toContain("reddit.com/submit");
    expect(html).toContain("Copy link");
    expect(html).toContain(">Share<");
    expect(html).toContain("card-button");
  });

  it("supports lead text sharing without a URL", () => {
    vi.stubGlobal("navigator", {});
    const html = renderToStaticMarkup(
      createElement(ShareBar, {
        title: "Meera Nair",
        message: "Meera Nair, Northline\n+91 98450 12345",
        compact: true,
        copyLabel: "Copy details",
      }),
    );

    expect(html).toContain("https://wa.me/?text=");
    expect(html).toContain("https://t.me/share/url?text=");
    expect(html).not.toContain("reddit.com/submit");
    expect(html).toContain("Copy details");
  });
});

describe("SocialLinks markup", () => {
  it("renders nothing when no social links are configured", () => {
    expect(renderToStaticMarkup(createElement(SocialLinks, { links: [], variant: "footer" }))).toBe("");
    expect(renderToStaticMarkup(createElement(SocialLinks, { links: [], variant: "settings" }))).toBe("");
  });

  it("renders configured footer and settings links with safe external attributes", () => {
    const links = [
      { id: "whatsapp" as const, label: "WhatsApp", href: "https://example.com/wa" },
      { id: "telegram" as const, label: "Telegram", href: "https://example.com/tg" },
      { id: "reddit" as const, label: "Reddit", href: "https://example.com/r" },
    ];

    const footerHtml = renderToStaticMarkup(
      createElement(SocialLinks, { links, variant: "footer" }),
    );
    expect(footerHtml).toContain('aria-label="Social links"');
    expect(footerHtml).toContain('href="https://example.com/wa"');
    expect(footerHtml).toContain('href="https://example.com/tg"');
    expect(footerHtml).toContain('href="https://example.com/r"');
    expect(footerHtml).toContain('rel="noopener noreferrer"');

    const settingsHtml = renderToStaticMarkup(
      createElement(SocialLinks, { links, variant: "settings" }),
    );
    expect(settingsHtml).toContain("Community");
    expect(settingsHtml).toContain('href="https://example.com/tg"');
    expect(settingsHtml).not.toContain("—");
  });
});
