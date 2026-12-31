import type { ContactFields } from "@leadlens/shared";
import { hasContactField, CONTACT_KEYS } from "./lead-fields";
import { inferCompany, parseCardText } from "./ocr-parse";

export interface QrContact {
  fields: ContactFields;
  /** What the code held that has no field of its own, such as a job title. */
  notes: string;
  /**
   * "contact" codes hold a person's details. A "link" or "text" code on a card or badge is
   * often only a website or a ticket number, so the print around it is still worth reading.
   */
  kind: "contact" | "link" | "text";
}

const NO_FIELDS: ContactFields = { name: "", phone: "", email: "", company: "", website: "" };

/** Turns the text inside a QR code, or pasted text, into contact fields. */
export function parseQrText(raw: string): QrContact {
  const text = raw.replace(/^\uFEFF/, "").trim();
  if (/^BEGIN:VCARD/i.test(text)) return parseVcard(text);
  if (/^MECARD:/i.test(text)) return parseMecard(text);

  const phone = /^tel:([^?;]+)/i.exec(text) ?? /^https?:\/\/(?:wa\.me|api\.whatsapp\.com\/send\/?\?phone=)\/?\+?(\d{7,15})/i.exec(text);
  if (phone) {
    const isLink = !/^tel:/i.test(text);
    return contact({ phone: `${isLink ? "+" : ""}${decode(phone[1]!).trim()}` });
  }
  const email = /^mailto:([^?]+)/i.exec(text);
  if (email) return contact({ email: decode(email[1]!).trim() });
  if (/^(?:https?:\/\/|www\.)\S+$/i.test(text)) {
    const website = cleanUrl(text);
    return { fields: { ...NO_FIELDS, website }, notes: "", kind: "link" };
  }

  const fields = parseCardText(text);
  return { fields, notes: hasContactField(fields) ? "" : text, kind: "text" };
}

/** Whether a code says enough about a person that the print around it adds little. */
export function isFullContact({ kind, fields }: QrContact): boolean {
  return kind === "contact" && Boolean(fields.name && (fields.phone || fields.email));
}

/** Fills only what is still blank, so print that was read stays as it is. */
export function fillBlanks(fields: ContactFields, extra: ContactFields): ContactFields {
  const filled = { ...fields };
  for (const key of CONTACT_KEYS) filled[key] ||= extra[key];
  return filled;
}

function contact(found: Partial<ContactFields>, notes: ReadonlyArray<string | undefined> = []): QrContact {
  const fields = { ...NO_FIELDS, ...found };
  fields.company ||= inferCompany(fields);
  return { fields, notes: notes.filter(Boolean).join("\n"), kind: "contact" };
}

interface Property {
  name: string;
  /** Upper-case parameters such as "TYPE=CELL,VOICE" or, in old cards, only "CELL". */
  parameters: string;
  value: string;
}

function parseVcard(text: string): QrContact {
  const properties = readProperties(text);
  // Only the first person, for codes that hold several.
  const end = properties.findIndex(({ name }) => name === "END");
  const card = end < 0 ? properties : properties.slice(0, end);
  const values = (name: string) =>
    card.filter((property) => property.name === name && property.value.trim());
  const first = (name: string) => values(name)[0]?.value ?? "";

  const phones = values("TEL")
    .filter(({ parameters }) => !/\bFAX\b/.test(parameters) || /\bVOICE\b/.test(parameters))
    .sort((a, b) => phoneRank(b) - phoneRank(a))
    .map(({ value }) => unescapeText(value).replace(/^tel:/i, "").replace(/;ext=/i, " ext "));
  const emails = values("EMAIL")
    .sort((a, b) => Number(isPreferred(b)) - Number(isPreferred(a)))
    .map(({ value }) => unescapeText(value).replace(/^mailto:/i, ""));
  const websites = values("URL").map(({ value }) => cleanUrl(unescapeText(value)));
  const [family = "", given = "", middle = ""] = splitEscaped(first("N"), ";").map(unescapeText);
  const address = splitEscaped(first("ADR"), ";").map(unescapeText).filter(Boolean).join(", ");

  return contact(
    {
      name: unescapeText(first("FN")) || [given, middle, family].filter(Boolean).join(" "),
      phone: phones[0] ?? "",
      email: emails[0] ?? "",
      company: unescapeText(splitEscaped(first("ORG"), ";")[0] ?? ""),
      website: websites[0] ?? "",
    },
    [
      unescapeText(first("TITLE") || first("ROLE")),
      ...others("Phone", phones),
      ...others("Email", emails),
      ...others("Website", websites),
      address && `Address: ${address}`,
      unescapeText(first("NOTE")),
    ],
  );
}

function others(label: string, values: string[]): string[] {
  return [...new Set(values)].slice(1).map((value) => `${label}: ${value}`);
}

function isPreferred({ parameters }: Property): boolean {
  return /\bPREF\b/.test(parameters);
}

/** A mobile number is the one that also works for messages. */
function phoneRank(property: Property): number {
  return (/\b(?:CELL|MOBILE|IPHONE)\b/.test(property.parameters) ? 2 : 0) + (isPreferred(property) ? 1 : 0);
}

function readProperties(text: string): Property[] {
  const lines = text
    // Quoted-printable text continues after a "=" at the end of the line.
    .replace(/^[^:\r\n]*QUOTED-PRINTABLE[^:\r\n]*:(?:[^\r\n]*=\r?\n)+/gim, (part) => part.replace(/=\r?\n/g, ""))
    // Everything else continues after a line break and a space.
    .replace(/\r?\n[ \t]/g, "")
    .split(/\r?\n|\r/);
  return lines.flatMap((line) => {
    const match = /^(?:[\w-]+\.)?([\w-]+)((?:;(?:"[^"]*"|[^":])*)?):(.*)$/.exec(line.trim());
    if (!match) return [];
    const [, name = "", parameters = "", value = ""] = match;
    const upper = parameters.toUpperCase();
    return [
      {
        name: name.toUpperCase(),
        parameters: upper,
        value: upper.includes("QUOTED-PRINTABLE") ? decodeQuotedPrintable(value) : value,
      },
    ];
  });
}

function decodeQuotedPrintable(value: string): string {
  return decode(value.replace(/%/g, "%25").replace(/=([0-9a-f]{2})/gi, "%$1"));
}

function parseMecard(text: string): QrContact {
  const found = new Map<string, string[]>();
  for (const part of splitEscaped(text.slice("MECARD:".length), ";")) {
    const match = /^\s*([A-Z-]+):(.*)$/is.exec(part);
    if (!match || !match[2]!.trim()) continue;
    const key = match[1]!.toUpperCase();
    found.set(key, [...(found.get(key) ?? []), match[2]!]);
  }
  const values = (key: string) => (found.get(key) ?? []).map(unescapeText);
  const phones = values("TEL");
  const emails = values("EMAIL");
  const websites = values("URL").map(cleanUrl);
  // Names are written "Nair,Meera".
  const [family = "", given = ""] = splitEscaped(found.get("N")?.[0] ?? "", ",").map(unescapeText);
  return contact(
    {
      name: [given, family].filter(Boolean).join(" "),
      phone: phones[0] ?? "",
      email: emails[0] ?? "",
      company: values("ORG")[0] ?? "",
      website: websites[0] ?? "",
    },
    [
      values("TITLE")[0],
      ...others("Phone", phones),
      ...others("Email", emails),
      ...others("Website", websites),
      ...values("ADR").map((address) => `Address: ${address}`),
      ...values("NOTE"),
    ],
  );
}

/** Splits at separators that are not escaped with a backslash. */
function splitEscaped(text: string, separator: "," | ";"): string[] {
  const parts = [""];
  for (let index = 0; index < text.length; index++) {
    const character = text[index]!;
    if (character === "\\") parts[parts.length - 1] += character + (text[++index] ?? "");
    else if (character === separator) parts.push("");
    else parts[parts.length - 1] += character;
  }
  return parts;
}

function unescapeText(text: string): string {
  return text
    .replace(/\\(.)/gs, (_, character: string) => (/n/i.test(character) ? "\n" : character))
    .trim();
}

/** The way cards print it: without "https://" or a slash at the end. */
function cleanUrl(url: string): string {
  return url.trim().replace(/^https?:\/\//i, "").replace(/\/$/, "");
}

/** Leaves text that is not valid percent-encoding as it is. */
function decode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}
