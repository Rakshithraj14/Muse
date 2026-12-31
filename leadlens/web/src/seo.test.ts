import { describe, expect, it } from "vitest";
import indexHtml from "../index.html?raw";
import manifestRaw from "../public/manifest.webmanifest?raw";
import ogImageUrl from "../public/og-image.png?inline";
import robotsTxt from "../public/robots.txt?raw";
import sitemapXml from "../public/sitemap.xml?raw";
import { LANDING_FAQS, LANDING_FEATURES, SITE_URL } from "./core/landing-content";

const CANONICAL = `${SITE_URL}/`;
const OG_IMAGE = `${SITE_URL}/og-image.png`;

function extractJsonLd(html: string): Array<Record<string, unknown>> {
  const matches = [...html.matchAll(/<script\s+type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  return matches.map((match) => JSON.parse(match[1]!) as Record<string, unknown>);
}

function readPngSize(dataUrl: string): { width: number; height: number } {
  const prefix = "data:image/png;base64,";
  expect(dataUrl.startsWith(prefix)).toBe(true);
  const binary = atob(dataUrl.slice(prefix.length));
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  const view = new DataView(bytes.buffer);
  // PNG signature is 8 bytes, IHDR length 4 bytes, "IHDR" 4 bytes, then width & height (big-endian uint32).
  expect([...bytes.slice(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

function normalizeText(value: string): string {
  return value.replaceAll("&amp;", "&").replace(/\s+/g, " ").trim();
}

describe("SEO metadata and structured data", () => {
  it("defines title, description, robots, canonical, OpenGraph, and Twitter card tags", () => {
    expect(indexHtml).toMatch(/<title>LeadLens — Business Card &amp; Badge Scanner App<\/title>/);
    expect(indexHtml).toMatch(/<meta\s+name="description"\s+content="[^"]+"/s);
    expect(indexHtml).toContain('<meta name="robots" content="index, follow" />');
    expect(indexHtml).toContain(`<link rel="canonical" href="${CANONICAL}" />`);

    for (const tag of [
      '<meta property="og:type" content="website" />',
      '<meta property="og:site_name" content="LeadLens" />',
      '<meta property="og:locale" content="en_IN" />',
      `<meta property="og:url" content="${CANONICAL}" />`,
      `<meta property="og:image" content="${OG_IMAGE}" />`,
      '<meta property="og:image:type" content="image/png" />',
      '<meta property="og:image:width" content="1200" />',
      '<meta property="og:image:height" content="630" />',
      '<meta name="twitter:card" content="summary_large_image" />',
      `<meta name="twitter:image" content="${OG_IMAGE}" />`,
    ]) {
      expect(indexHtml).toContain(tag);
    }
  });

  it("ships a valid 1200x630 PNG OG image", () => {
    expect(readPngSize(ogImageUrl)).toEqual({ width: 1200, height: 630 });
  });

  it("contains honest SoftwareApplication JSON-LD with no fake ratings or reviews", () => {
    const schemas = extractJsonLd(indexHtml);
    const app = schemas.find((item) => item["@type"] === "SoftwareApplication");
    expect(app).toBeDefined();
    expect(app?.url).toBe(CANONICAL);
    expect(app?.image).toBe(OG_IMAGE);
    expect(app?.offers).toEqual({
      "@type": "Offer",
      price: "0",
      priceCurrency: "INR",
    });

    const serialized = JSON.stringify(schemas);
    expect(serialized).not.toMatch(/aggregateRating|ratingValue|reviewCount|"review"/i);
  });

  it("keeps FAQPage JSON-LD aligned with visible landing FAQ content", () => {
    const schemas = extractJsonLd(indexHtml);
    const faq = schemas.find((item) => item["@type"] === "FAQPage");
    expect(faq).toBeDefined();
    const entities = faq?.mainEntity as Array<{
      name: string;
      acceptedAnswer: { text: string };
    }>;
    expect(entities.map((entry) => ({ question: entry.name, answer: entry.acceptedAnswer.text }))).toEqual(
      LANDING_FAQS,
    );
  });

  it("prerenders semantic landing content inside #root plus a noscript fallback", () => {
    const rootMatch = indexHtml.match(/<div id="root">([\s\S]*?)<\/div>\s*<noscript>/);
    expect(rootMatch).not.toBeNull();
    const prerendered = normalizeText(rootMatch![1]!);

    expect(rootMatch![1]).toContain("<header");
    expect(rootMatch![1]).toContain("<nav");
    expect(rootMatch![1]).toContain("<main");
    expect(rootMatch![1]).toContain("<section");
    expect(rootMatch![1]).toContain("<footer");
    expect(rootMatch![1]!.match(/<h1[\s>]/g)).toHaveLength(1);

    for (const feature of LANDING_FEATURES) {
      expect(prerendered).toContain(feature.title);
      expect(prerendered).toContain(feature.body);
    }
    for (const faq of LANDING_FAQS) {
      expect(prerendered).toContain(faq.question);
      expect(prerendered).toContain(faq.answer);
    }
    expect(indexHtml).toContain("<noscript>");
  });
});

describe("crawl files and web manifest", () => {
  it("exposes sitemap in robots.txt without disallowing /c/ visiting cards", () => {
    expect(robotsTxt).toContain("User-agent: *");
    expect(robotsTxt).toContain("Allow: /");
    expect(robotsTxt).toContain(`Sitemap: ${SITE_URL}/sitemap.xml`);
    expect(robotsTxt).not.toMatch(/^Disallow:\s*\/c\/?/m);
  });

  it("lists only the canonical root URL without hash fragments in sitemap.xml", () => {
    expect(sitemapXml).toContain(`<loc>${CANONICAL}</loc>`);
    expect(sitemapXml).not.toContain("#");
  });

  it("keeps manifest.webmanifest valid and aligned with card + badge scanning", () => {
    const manifest = JSON.parse(manifestRaw) as { name: string; description: string };
    expect(manifest.name).toBe("LeadLens");
    expect(manifest.description).toMatch(/business card/i);
    expect(manifest.description).toMatch(/badge/i);
  });
});
