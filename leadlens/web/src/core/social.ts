import type { Lead } from "@leadlens/shared";

export type SocialPlatform = "whatsapp" | "telegram" | "reddit";

export interface SocialLink {
  readonly id: SocialPlatform;
  readonly label: string;
  readonly href: string;
}

export interface SocialEnv {
  readonly VITE_SOCIAL_WHATSAPP_URL?: string;
  readonly VITE_SOCIAL_TELEGRAM_URL?: string;
  readonly VITE_SOCIAL_REDDIT_URL?: string;
}

export const LEADLENS_SHARE_TITLE = "LeadLens: free on-device business card and badge scanner";

export const LEADLENS_SHARE_MESSAGE =
  "LeadLens reads business cards, event badges, and contact QR codes on your device. Free local storage with CSV export and no forced sign-up.";

/** Opens WhatsApp share composer with text and an optional link appended. */
export function whatsappShareUrl(text: string, url = ""): string {
  const payload = [text.trim(), url.trim()].filter(Boolean).join(" ");
  return `https://wa.me/?text=${encodeURIComponent(payload)}`;
}

/** Opens Telegram share dialog with a link and/or message text. */
export function telegramShareUrl(text: string, url = ""): string {
  const cleanUrl = url.trim();
  const cleanText = text.trim();
  const params: string[] = [];
  if (cleanUrl) params.push(`url=${encodeURIComponent(cleanUrl)}`);
  if (cleanText) params.push(`text=${encodeURIComponent(cleanText)}`);
  return `https://t.me/share/url${params.length > 0 ? `?${params.join("&")}` : ""}`;
}

/** Opens Reddit link submission with title and URL prefilled. */
export function redditShareUrl(title: string, url: string): string {
  return `https://www.reddit.com/submit?url=${encodeURIComponent(url.trim())}&title=${encodeURIComponent(title.trim())}`;
}

/** Short honest text accompanying a shared e-visiting card link. */
export function cardShareMessage({
  name,
  company,
  isOwner = false,
}: {
  name?: string;
  company?: string;
  isOwner?: boolean;
}): string {
  if (isOwner) {
    return "Here is my digital visiting card. Save my contact details or leave yours.";
  }
  const cleanName = (name ?? "").trim();
  const cleanCompany = (company ?? "").trim();
  const who = [cleanName, cleanCompany ? `(${cleanCompany})` : ""].filter(Boolean).join(" ");
  return who ? `${who}: digital visiting card.` : "Digital visiting card on LeadLens.";
}

/** Plain-text summary for forwarding a saved lead via WhatsApp or Telegram. */
export function leadShareText(
  lead: Pick<Lead, "name" | "company" | "phone" | "email" | "website">,
): string {
  const name = lead.name.trim();
  const company = lead.company.trim();
  const heading = company && company !== name ? [name, company].filter(Boolean).join(", ") : name;
  return [heading, lead.phone.trim(), lead.email.trim(), lead.website.trim()]
    .filter(Boolean)
    .join("\n");
}

/** Validates an optional social profile URL. Only https URLs are accepted. */
export function safeSocialUrl(raw?: string): string | null {
  const value = (raw ?? "").trim();
  if (!value) return null;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "https:" || !parsed.hostname) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

const SOCIAL_CONFIG: ReadonlyArray<{
  id: SocialPlatform;
  label: string;
  key: keyof SocialEnv;
}> = [
  { id: "whatsapp", label: "WhatsApp", key: "VITE_SOCIAL_WHATSAPP_URL" },
  { id: "telegram", label: "Telegram", key: "VITE_SOCIAL_TELEGRAM_URL" },
  { id: "reddit", label: "Reddit", key: "VITE_SOCIAL_REDDIT_URL" },
];

/** Returns only configured, valid https social profile links. Empty config returns []. */
export function readSocialLinks(env: SocialEnv): SocialLink[] {
  const links: SocialLink[] = [];
  for (const item of SOCIAL_CONFIG) {
    const href = safeSocialUrl(env[item.key]);
    if (href) links.push({ id: item.id, label: item.label, href });
  }
  return links;
}

/** Whether the browser supports the native Web Share API. */
export function canUseNativeShare(nav?: { share?: unknown }): boolean {
  const target = nav ?? (typeof navigator !== "undefined" ? navigator : undefined);
  return typeof target?.share === "function";
}
