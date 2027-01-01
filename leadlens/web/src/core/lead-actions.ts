import type { Lead } from "@leadlens/shared";
import { dialNumber, whatsappNumber } from "./phone";

const HONORIFIC = /^(?:dr|mr|mrs|ms|miss|prof|er|adv|shri|smt)\b\.?\s+/i;

/** "MN" for "Dr. Meera Lakshmi Nair". Empty for a name without letters. */
export function personInitials(name: string): string {
  const letters = name
    .trim()
    .replace(HONORIFIC, "")
    .split(/[\s.]+/)
    .flatMap((word) => /[\p{L}\p{N}]/u.exec(word) ?? []);
  return [...new Set([0, letters.length - 1])].map((index) => letters[index] ?? "").join("").toUpperCase();
}

/** The name to greet someone by: "Meera" for "Dr. Meera Nair", "A. Kumar" for "A. Kumar". */
export function greetingName(name: string): string {
  const plain = name.trim().replace(HONORIFIC, "");
  const first = plain.split(/\s+/)[0] ?? "";
  return first.replace(/\./g, "").length > 1 ? first : plain;
}

/** A short subject line for a first email to a lead. */
export function introSubject(eventName?: string): string {
  const where = eventName?.trim();
  return where ? `Great meeting you at ${where}` : "Great connecting with you";
}

/** A short first message. The user can change it before sending. */
export function introMessage(name: string, eventName?: string): string {
  const greeting = ["Hi", greetingName(name)].filter(Boolean).join(" ");
  const where = eventName ? ` at ${eventName}` : "";
  return `${greeting}, it was great meeting you${where}. I'd love to stay in touch.`;
}

/** Second-level names that act as part of the ending, as in "zenith.co.in" and "zenith.com.au". */
const SHARED_SECOND_LEVEL =
  /^(?:ac|asn|co|com|ed|edu|firm|gen|go|gob|gouv|gov|govt|gr|gub|id|ind|ltd|me|mil|ne|net|nhs|nic|nom|or|org|plc|res|sch|school|web)$/i;

function addScheme(website: string): string {
  return /^[a-z][a-z\d+.-]*:\/\//i.test(website) ? website : `https://${website}`;
}

/**
 * Printed website text with a scheme, as a best guess where the site cannot be asked first.
 * Cards often add "www." to a subdomain that has no such host, so "www.services.example.com"
 * becomes "services.example.com". "www.example.com" and "www.example.co.in" have no subdomain
 * and stay as they are.
 */
export function withScheme(website: string): string {
  return addScheme(website).replace(/^(https?:\/\/)www\.([^\s/:@?#\\]+)(?=[/:?#]|$)/i, (whole, scheme: string, host: string) => {
    const labels = host.split(".").filter(Boolean);
    const isSharedEnding = labels.at(-1)?.length === 2 && SHARED_SECOND_LEVEL.test(labels.at(-2) ?? "");
    return labels.length > (isSharedEnding ? 3 : 2) ? scheme + host : whole;
  });
}

/**
 * A lead's website as a link, or null when it is not a web address.
 * The text may come from a scan or a stranger's QR code, so only http and https pass.
 */
export function websiteUrl(website: string): string | null {
  return webHref(withScheme(website.trim()));
}

/** Like `websiteUrl`, with the host exactly as the card has it. */
export function printedWebsiteUrl(website: string): string | null {
  return webHref(addScheme(website.trim()));
}

function webHref(link: string): string | null {
  try {
    const url = new URL(link);
    const isWeb = url.protocol === "https:" || url.protocol === "http:";
    // Text before an "@" is a login, not a site: an email address, or a disguised link.
    return isWeb && !url.username && !url.password && /[^.]\.[^.]/.test(url.hostname) ? url.href : null;
  } catch {
    return null;
  }
}

/** Links that open WhatsApp, the phone app and the mail app. Null when a lead lacks what it takes. */
export function contactLinks({ name, phone, email }: Pick<Lead, "name" | "phone" | "email">, eventName?: string) {
  const number = whatsappNumber(phone);
  const dial = dialNumber(phone);
  return {
    whatsapp: number && `https://wa.me/${number}?text=${encodeURIComponent(introMessage(name, eventName))}`,
    call: dial ? `tel:${dial}` : null,
    // Encoded so that a scanned address cannot add its own subject or recipients.
    email: email ? `mailto:${encodeURIComponent(email).replace(/%40/g, "@")}` : null,
  };
}
