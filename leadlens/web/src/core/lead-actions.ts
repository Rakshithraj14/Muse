import type { Lead } from "@leadlens/shared";
import { dialNumber, whatsappNumber } from "./phone";

/** The name to greet someone by: "Meera" for "Dr. Meera Nair", "A. Kumar" for "A. Kumar". */
export function greetingName(name: string): string {
  const plain = name.trim().replace(/^(?:dr|mr|mrs|ms|miss|prof|er|adv|shri|smt)\b\.?\s+/i, "");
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

/**
 * A lead's website as a link, or null when it is not a web address.
 * The text may come from a scan or a stranger's QR code, so only http and https pass.
 */
export function websiteUrl(website: string): string | null {
  const text = website.trim();
  if (!text) return null;
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : `https://${text}`);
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
