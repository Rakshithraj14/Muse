import type { PublicCard } from "@leadlens/shared";

export const DEFAULT_BRAND_COLOR = "#ff6a00";

export interface BrandSwatch {
  readonly label: string;
  readonly value: string;
}

export const BRAND_SWATCHES: ReadonlyArray<BrandSwatch> = [
  { label: "Orange", value: "#ff6a00" },
  { label: "Slate", value: "#334155" },
  { label: "Lime", value: "#c8f135" },
  { label: "Cobalt", value: "#2563eb" },
  { label: "Emerald", value: "#059669" },
  { label: "Crimson", value: "#dc2626" },
  { label: "Violet", value: "#7c3aed" },
  { label: "Charcoal", value: "#18181b" },
];

export interface CardTheme {
  base: string;
  isLightPanel: boolean;
  panelGradient: string;
  panelBorder: string;
  panelInk: string;
  panelMutedInk: string;
  cornerMarkInk: string;
  chipBg: string;
  chipInk: string;
  traceStroke: string;
  qrBg: string;
  qrInk: string;
  qrCaptionInk: string;
  logoBg: string;
  logoInk: string;
  logoBorder: string;
}

interface Rgb {
  r: number;
  g: number;
  b: number;
}

interface Hsl {
  h: number;
  s: number;
  l: number;
}

export function isValidHexColor(value: string | null | undefined): value is string {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value.trim());
}

export function normalizeBrandColor(value: string | null | undefined): string {
  return isValidHexColor(value) ? value.trim().toLowerCase() : DEFAULT_BRAND_COLOR;
}

function hexToRgb(hex: string): Rgb {
  const clean = normalizeBrandColor(hex).slice(1);
  return {
    r: Number.parseInt(clean.slice(0, 2), 16),
    g: Number.parseInt(clean.slice(2, 4), 16),
    b: Number.parseInt(clean.slice(4, 6), 16),
  };
}

function rgbToHex({ r, g, b }: Rgb): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
  return `#${clamp(r)}${clamp(g)}${clamp(b)}`;
}

function rgbToHsl({ r, g, b }: Rgb): Hsl {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
  else if (max === gn) h = ((bn - rn) / d + 2) / 6;
  else h = ((rn - gn) / d + 4) / 6;
  return { h: h * 360, s, l };
}

function hslToRgb({ h, s, l }: Hsl): Rgb {
  const hue = ((h % 360) + 360) % 360 / 360;
  if (s === 0) {
    const v = l * 255;
    return { r: v, g: v, b: v };
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const channel = (t: number) => {
    let x = t;
    if (x < 0) x += 1;
    if (x > 1) x -= 1;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  return {
    r: channel(hue + 1 / 3) * 255,
    g: channel(hue) * 255,
    b: channel(hue - 1 / 3) * 255,
  };
}

function shiftHsl(hex: string, { dh = 0, ds = 0, dl = 0, sMax = 1, sMin = 0, lMax = 1, lMin = 0 }): string {
  const hsl = rgbToHsl(hexToRgb(hex));
  return rgbToHex(
    hslToRgb({
      h: hsl.h + dh,
      s: Math.max(sMin, Math.min(sMax, hsl.s + ds)),
      l: Math.max(lMin, Math.min(lMax, hsl.l + dl)),
    }),
  );
}

/** WCAG 2.1 relative luminance for a 6-digit hex colour. */
export function relativeLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  const linear = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

/** WCAG contrast ratio between two hex colours (1 to 21). */
export function contrastRatio(hexA: string, hexB: string): number {
  const a = relativeLuminance(hexA);
  const b = relativeLuminance(hexB);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/**
 * Derives a complete, accessible flipping-card palette from any company brand hex colour.
 * Preserves the signature orange glow on bright warm brands and the slate-navy sheen on dark brands,
 * while keeping QR modules crisp and scannable on the matte-black back face.
 */
export function deriveCardTheme(rawColor?: string | null): CardTheme {
  const base = normalizeBrandColor(rawColor);
  const darkInk = "#0c0a09";
  const lightInk = "#f8fafc";
  const contrastWithDark = contrastRatio(base, darkInk);
  const contrastWithLight = contrastRatio(base, lightInk);
  const isLightPanel = contrastWithDark >= contrastWithLight;

  // Match the warm top-right highlight and deeper bottom-left shade of both reference cards.
  const highlight = isLightPanel
    ? shiftHsl(base, { dh: 12, dl: 0.14, lMax: 0.76 })
    : shiftHsl(base, { dl: 0.12, sMax: 0.48, lMax: 0.44 });
  const deep = isLightPanel
    ? shiftHsl(base, { dh: -6, dl: -0.04, lMin: 0.38 })
    : shiftHsl(base, { dl: -0.1, lMin: 0.11 });

  // Lift very dark brand colours so #0b0a09 QR modules always remain scannable (matches dark reference).
  let qrBg = base;
  if (contrastRatio(qrBg, "#0b0a09") < 5.2) {
    const hsl = rgbToHsl(hexToRgb(base));
    qrBg = rgbToHex(
      hslToRgb({
        h: hsl.h,
        s: Math.min(hsl.s, 0.24),
        l: 0.64,
      }),
    );
  }

  // Ensure caption text on the #0b0a09 right panel stays readable (AA >= 4.5:1).
  let qrCaptionInk = base;
  if (contrastRatio(qrCaptionInk, "#0b0a09") < 4.5) {
    qrCaptionInk = shiftHsl(base, { dl: 0.28, sMax: 0.55, lMin: 0.62, lMax: 0.8 });
  }

  // Chip label text: warm tinted accent on dark chips (orange ref) or crisp light ink on slate chips (dark ref).
  const chipInk = isLightPanel
    ? shiftHsl(base, { dl: 0.16, lMin: 0.64, lMax: 0.86 })
    : "#f1f5f9";

  return {
    base,
    isLightPanel,
    panelGradient: `radial-gradient(ellipse 85% 75% at 72% 16%, ${highlight} 0%, transparent 68%), linear-gradient(155deg, ${base} 0%, ${deep} 100%)`,
    panelBorder: isLightPanel ? "rgb(12 10 9 / 0.14)" : "rgb(248 250 252 / 0.14)",
    panelInk: isLightPanel ? darkInk : lightInk,
    panelMutedInk: isLightPanel ? "rgb(12 10 9 / 0.82)" : "rgb(241 245 249 / 0.84)",
    cornerMarkInk: isLightPanel ? "rgb(12 10 9 / 0.34)" : "rgb(248 250 252 / 0.38)",
    chipBg: isLightPanel ? "rgb(28 18 10 / 0.86)" : "rgb(255 255 255 / 0.14)",
    chipInk,
    traceStroke: isLightPanel ? "rgb(28 18 10 / 0.42)" : "rgb(226 232 240 / 0.42)",
    qrBg,
    qrInk: "#0b0a09",
    qrCaptionInk,
    logoBg: isLightPanel ? shiftHsl(base, { dh: -8, dl: -0.02, lMin: 0.4, lMax: 0.68 }) : "#f8fafc",
    logoInk: darkInk,
    logoBorder: isLightPanel ? "rgb(12 10 9 / 0.14)" : "rgb(255 255 255 / 0.2)",
  };
}

/** Extracts a clean domain label for the `$ domain --connect name_` terminal line. */
export function terminalDomain(card: Pick<PublicCard, "website" | "email" | "company">): string {
  const rawSite = card.website.trim();
  if (rawSite) {
    const host = rawSite
      .replace(/^(?:https?:\/\/)?(?:www\.)?/i, "")
      .split(/[/?#]/)[0]
      ?.toLowerCase();
    if (host && host.includes(".")) return host;
  }
  const emailAt = card.email.trim().lastIndexOf("@");
  if (emailAt > 0) {
    const emailDomain = card.email.trim().slice(emailAt + 1).toLowerCase();
    if (emailDomain.includes(".")) return emailDomain;
  }
  const companySlug = card.company
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9.]+/g, "")
    .slice(0, 24);
  return companySlug || "leadlens";
}

const HONORIFIC = /^(?:dr|mr|mrs|ms|miss|prof|er|adv|shri|smt)\b\.?\s+/i;

/** Extracts the lowercase handle used in `$ domain --connect <handle>_`. */
export function terminalHandle(name: string): string {
  const plain = name.trim().replace(HONORIFIC, "");
  const firstWord = plain.split(/\s+/)[0] ?? "";
  const cleaned = firstWord.toLowerCase().replace(/[^a-z0-9]/g, "");
  return cleaned || "hello";
}

export function terminalLine(card: Pick<PublicCard, "name" | "website" | "email" | "company">): string {
  return `$ ${terminalDomain(card)} --connect ${terminalHandle(card.name)}_`;
}

/** Strips LinkedIn URL prefixes to leave a crisp display handle for the `IN` chip. */
export function linkedinHandle(raw: string | undefined): string {
  if (!raw) return "";
  return raw
    .trim()
    .replace(/^(?:https?:\/\/)?(?:www\.)?linkedin\.com\/(?:in|company)\//i, "")
    .replace(/\/+$/, "");
}

/** Normalizes a LinkedIn handle or URL into a safe https:// profile link, or null. */
export function linkedinHref(raw: string | undefined): string | null {
  const value = (raw ?? "").trim();
  if (!value || value.includes("\\") || value.includes("@")) return null;
  if (/^(?:https?:\/\/)?(?:www\.)?linkedin\.com\//i.test(value)) {
    const candidate = /^https?:\/\//i.test(value) ? value : `https://${value}`;
    try {
      const url = new URL(candidate);
      const host = url.hostname.toLowerCase();
      if (
        (url.protocol === "https:" || url.protocol === "http:") &&
        !url.username &&
        !url.password &&
        (host === "linkedin.com" || host === "www.linkedin.com")
      ) {
        return url.protocol === "http:" ? url.href.replace(/^http:/i, "https:") : url.href;
      }
    } catch {
      return null;
    }
    return null;
  }
  const handle = value.replace(/^@/, "");
  return /^[a-zA-Z0-9._%-]+$/.test(handle) ? `https://www.linkedin.com/in/${encodeURIComponent(handle)}` : null;
}

/** Validates and normalizes a Calendly link to https://calendly.com/..., or null. */
export function calendlyHref(raw: string | undefined): string | null {
  const value = (raw ?? "").trim();
  if (!value || value.includes("\\") || value.includes("@")) return null;
  const candidate = /^https?:\/\//i.test(value) ? value : `https://${value}`;
  try {
    const url = new URL(candidate);
    const host = url.hostname.toLowerCase();
    if (
      (url.protocol !== "https:" && url.protocol !== "http:") ||
      url.username ||
      url.password ||
      (host !== "calendly.com" && host !== "www.calendly.com") ||
      url.pathname.length <= 1
    ) {
      return null;
    }
    return url.protocol === "http:" ? url.href.replace(/^http:/i, "https:") : url.href;
  } catch {
    return null;
  }
}

/** Crisp display label for the `CAL` chip on the visiting card. */
export function calendlyLabel(raw: string | undefined): string {
  const href = calendlyHref(raw);
  if (!href) return "";
  try {
    const url = new URL(href);
    return `calendly.com${url.pathname}`.replace(/\/+$/, "");
  } catch {
    return "";
  }
}

/** Only renders safe https:// or raster PNG/JPEG/WebP data URLs as a card logo or photo image. */
export function safeLogoSrc(raw: string | undefined): string | null {
  const value = (raw ?? "").trim();
  if (!value) return null;
  if (/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value)) {
    return value;
  }
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

export const safeProfilePhotoSrc = safeLogoSrc;
