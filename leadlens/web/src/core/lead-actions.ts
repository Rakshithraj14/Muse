import type { Lead } from "@leadlens/shared";
import { mainNumber, whatsappNumber } from "./phone";

/** The name to greet someone by: "Meera" for "Dr. Meera Nair", "A. Kumar" for "A. Kumar". */
function greetingName(name: string): string {
  const plain = name.trim().replace(/^(?:dr|mr|mrs|ms|miss|prof|er|adv|shri|smt)\b\.?\s+/i, "");
  const first = plain.split(/\s+/)[0] ?? "";
  return first.replace(/\./g, "").length > 1 ? first : plain;
}

/** A short first message. The user can change it in WhatsApp before sending. */
export function introMessage(name: string, eventName?: string): string {
  const greeting = ["Hi", greetingName(name)].filter(Boolean).join(" ");
  const where = eventName ? ` at ${eventName}` : "";
  return `${greeting}, it was great meeting you${where}. I'd love to stay in touch.`;
}

/** Links that open WhatsApp, the phone app and the mail app. Null when a lead lacks what it takes. */
export function contactLinks({ name, phone, email }: Lead, eventName?: string) {
  const number = whatsappNumber(phone);
  const dial = mainNumber(phone).replace(/[^+\d]/g, "");
  return {
    whatsapp: number && `https://wa.me/${number}?text=${encodeURIComponent(introMessage(name, eventName))}`,
    call: dial ? `tel:${dial}` : null,
    // Encoded so that a scanned address cannot add its own subject or recipients.
    email: email ? `mailto:${encodeURIComponent(email).replace(/%40/g, "@")}` : null,
  };
}
