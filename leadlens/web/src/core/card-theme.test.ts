import { describe, expect, it } from "vitest";
import {
  contrastRatio,
  DEFAULT_BRAND_COLOR,
  deriveCardTheme,
  linkedinHandle,
  normalizeBrandColor,
  safeLogoSrc,
  terminalLine,
} from "./card-theme";

describe("card theme palette derivation", () => {
  it("normalizes valid hex colours and falls back on invalid inputs", () => {
    expect(normalizeBrandColor("#FF6A00")).toBe("#ff6a00");
    expect(normalizeBrandColor("orange")).toBe(DEFAULT_BRAND_COLOR);
    expect(normalizeBrandColor("")).toBe(DEFAULT_BRAND_COLOR);
    expect(normalizeBrandColor(undefined)).toBe(DEFAULT_BRAND_COLOR);
  });

  it("uses dark ink on bright orange/lime brands and white ink on dark slate brands", () => {
    const orange = deriveCardTheme("#ff6a00");
    expect(orange.isLightPanel).toBe(true);
    expect(orange.panelInk).toBe("#0c0a09");
    expect(contrastRatio(orange.qrBg, orange.qrInk)).toBeGreaterThanOrEqual(5);

    const lime = deriveCardTheme("#c8f135");
    expect(lime.isLightPanel).toBe(true);
    expect(contrastRatio(lime.qrBg, lime.qrInk)).toBeGreaterThanOrEqual(5);

    const slate = deriveCardTheme("#334155");
    expect(slate.isLightPanel).toBe(false);
    expect(slate.panelInk).toBe("#f8fafc");
    expect(contrastRatio(slate.qrBg, slate.qrInk)).toBeGreaterThanOrEqual(5);
    expect(contrastRatio(slate.qrCaptionInk, "#0b0a09")).toBeGreaterThanOrEqual(4.5);

    const charcoal = deriveCardTheme("#18181b");
    expect(charcoal.isLightPanel).toBe(false);
    expect(contrastRatio(charcoal.qrBg, charcoal.qrInk)).toBeGreaterThanOrEqual(5);
  });
});

describe("terminal line and display helpers", () => {
  it("formats '$ domain --connect name_' matching the reference cards", () => {
    expect(
      terminalLine({
        name: "Rakshith Raj",
        website: "https://www.gpu.net/about",
        email: "rakshith@gpu.net",
        company: "GPU.NET",
      }),
    ).toBe("$ gpu.net --connect rakshith_");

    expect(
      terminalLine({
        name: "Dr. Meera Nair",
        website: "",
        email: "meera@github.com",
        company: "Github",
      }),
    ).toBe("$ github.com --connect meera_");

    expect(
      terminalLine({
        name: "",
        website: "",
        email: "",
        company: "Rao Looms",
      }),
    ).toBe("$ raolooms --connect hello_");
  });

  it("extracts clean LinkedIn handles", () => {
    expect(linkedinHandle("https://www.linkedin.com/in/rakshith-raj-m-48344b2aa/")).toBe(
      "rakshith-raj-m-48344b2aa",
    );
    expect(linkedinHandle("rakshith-raj")).toBe("rakshith-raj");
    expect(linkedinHandle("")).toBe("");
  });

  it("rejects unsafe logo URLs (javascript, http, svg data URI)", () => {
    expect(safeLogoSrc("https://cdn.example.com/logo.png")).toBe("https://cdn.example.com/logo.png");
    expect(safeLogoSrc("data:image/png;base64,iVBORw0KGgo=")).toBe("data:image/png;base64,iVBORw0KGgo=");
    expect(safeLogoSrc("data:image/svg+xml;base64,PHN2Zz4=")).toBeNull();
    expect(safeLogoSrc("javascript:alert(1)")).toBeNull();
    expect(safeLogoSrc("http://insecure.example/logo.png")).toBeNull();
  });
});
