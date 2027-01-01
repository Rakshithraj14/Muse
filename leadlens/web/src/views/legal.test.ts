import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PrivacyView, TermsView } from "./LegalView";

describe("Privacy Policy and Terms pages", () => {
  it("documents every actual data flow, KV cache TTL, retention rule, and no em-dashes", () => {
    const html = renderToStaticMarkup(PrivacyView());
    expect(html).not.toContain("—");
    for (const phrase of [
      "Tesseract.js",
      "jsDelivr",
      "localStorage",
      "Cloudflare D1",
      "Cloudflare R2",
      "GPUNET",
      "z.ai/glm-5v-turbo",
      "z.ai/glm-5.3",
      "Google Gemini",
      "30-day TTL",
      "7-day TTL",
      "HMAC-SHA256",
      "Razorpay",
      "90 seconds",
      "7 days",
      "JSON",
      "CSV",
      "delete your account",
    ]) {
      expect(html).toContain(phrase);
    }
  });

  it("documents scanned contact responsibility, shared team AI quota, ownership deletion, and no em-dashes", () => {
    const html = renderToStaticMarkup(TermsView());
    expect(html).not.toContain("—");
    for (const phrase of [
      "permission",
      "AI",
      "Razorpay",
      "refund",
      "read-only",
      "owner",
      "AI quota pool",
      "handing the team over",
      "India",
    ]) {
      expect(html).toContain(phrase);
    }
  });
});
