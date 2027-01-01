import type { ContactFields } from "@leadlens/shared";
import { calendlyHref, linkedinHref } from "./card-theme";
import { withScheme } from "./lead-actions";

const MAX_LINE_BYTES = 75;

interface VcardFields extends ContactFields {
  title?: string;
  location?: string;
  notes?: string;
  linkedin?: string | undefined;
  calendly?: string | undefined;
}

/** A contact file that phones and mail apps open. Version 3.0, which all of them read. */
export function toVcard(contact: VcardFields): string {
  const { name, title, phone, email, company, website, location, notes = "", linkedin, calendly } = contact;
  const linkedinUrl = linkedinHref(linkedin);
  const calendlyUrl = calendlyHref(calendly);
  const words = name.split(/\s+/).filter(Boolean);
  const family = words.length > 1 ? words.pop()! : "";
  const lines = [
    "BEGIN:VCARD",
    "VERSION:3.0",
    `N:${escapeText(family)};${escapeText(words.join(" "))};;;`,
    `FN:${escapeText(name || company || email || phone || website)}`,
    company && `ORG:${escapeText(company)}`,
    title && `TITLE:${escapeText(title)}`,
    phone && `TEL;TYPE=CELL:${escapeText(phone)}`,
    email && `EMAIL;TYPE=INTERNET:${escapeText(email)}`,
    website && `URL:${escapeText(withScheme(website))}`,
    linkedinUrl && `URL;TYPE=LinkedIn:${escapeText(linkedinUrl)}`,
    calendlyUrl && `URL;TYPE=Calendly:${escapeText(calendlyUrl)}`,
    location && `ADR;TYPE=WORK:;;${escapeText(location)};;;;`,
    notes && `NOTE:${escapeText(notes)}`,
    "END:VCARD",
  ];
  return lines.flatMap((line) => (line ? `${fold(line)}\r\n` : [])).join("");
}

export function vcardFileName(title: string): string {
  const slug = title.replace(/[^\p{L}\p{M}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 60);
  return `${slug || "contact"}.vcf`;
}

/** Also keeps a line break in the text from starting a new vCard property. */
function escapeText(text: string): string {
  return text.replace(/[\\,;]/g, "\\$&").replace(/\r\n|\r|\n/g, "\\n");
}

/** Continues long lines on the next one after a space, without splitting a character. */
function fold(line: string): string {
  const encoder = new TextEncoder();
  let result = "";
  let used = 0;
  for (const character of line) {
    const size = encoder.encode(character).length;
    if (used + size > MAX_LINE_BYTES) {
      result += "\r\n ";
      used = 1;
    }
    result += character;
    used += size;
  }
  return result;
}
