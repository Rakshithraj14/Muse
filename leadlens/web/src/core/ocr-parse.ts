import type { ContactFields } from "@leadlens/shared";
import { confidenceIn, isNoiseLine, median, type OcrLine } from "./ocr-lines";

/** Turns pasted card text into contact fields. */
export function parseCardText(raw: string): ContactFields {
  const fields = parseSegments(
    splitSegments(raw).map((text) => ({ text, hasContact: false, source: null, size: 1 })),
  );
  return { ...fields, company: fields.company || inferCompany(fields) };
}

/**
 * Turns OCR lines into contact fields. Unlike pasted text, these carry how sure the
 * engine was and how large the print is. The company is only what is printed;
 * see inferCompany for the fallback.
 */
export function parseCardLines(lines: ReadonlyArray<OcrLine>): ContactFields {
  const heights = lines.map(printHeight);
  const typical = median(heights) || 1;
  return parseSegments(
    lines.flatMap((line, index) =>
      splitSegments(line.words.map((word) => word.text).join(" ")).map((text) => ({
        text,
        hasContact: false,
        source: line,
        size: heights[index]! / typical,
      })),
    ),
  );
}

/** The company's domain as a name, such as "Orbit" from meera@orbit.com, or "". */
export function inferCompany({ email, website }: Pick<ContactFields, "email" | "website">): string {
  const host = website.split("/")[0] || email.split("@")[1] || "";
  // On a company's own ending, such as global.acme, the label before it is not the name.
  if (!COMMON_ENDING.test(host)) return "";
  const label = companyDomainLabel(website, email);
  return label.length < 3 ? "" : label[0]!.toUpperCase() + label.slice(1);
}

/**
 * Email, phone and website are found by pattern and removed from the text.
 * The lines left over are scored to pick the most likely name and company.
 * A field with no convincing candidate is left empty for the user to fill in.
 */
function parseSegments(segments: Segment[]): ContactFields {
  const email = extractEmail(segments);
  const website = extractWebsite(segments);
  const phone = extractPhone(segments);

  const lines = segments
    .map(({ text: raw, hasContact, source, size }): Line => {
      const text = cleanLine(raw);
      // Measured now, so that an unsure email does not count against the name beside it.
      return { text, hasContact, size, confidence: source ? confidenceIn(text, [source]) : 100 };
    })
    .filter((line) => (line.text.match(/\p{L}/gu) ?? []).length >= 3);

  const labelledName = findLabelled(lines, /^name\s*[:-]\s*/i);
  const labelledCompany = findLabelled(lines, /^(?:company|organi[sz]ation|firm)\s*[:-]\s*/i);
  const domain = companyDomainLabel(website, email);

  const nameIndex = labelledName ? -1 : pickName(lines, email, domain);
  const name = labelledName || (lines[nameIndex]?.text ?? "");
  const company = labelledCompany || pickCompany(lines, nameIndex, name, domain);

  return { name, phone, email, company, website };
}

interface Segment {
  text: string;
  /** True once an email, phone or website has been taken out of the text. */
  hasContact: boolean;
  /** The OCR line it came from; null for pasted text. */
  source: OcrLine | null;
  /** Print height compared with the card's typical line. */
  size: number;
}

interface Line extends Omit<Segment, "source"> {
  /** 0 to 100, for the least certain word. */
  confidence: number;
}

/** A name or company with a word less certain than this is left out. */
const MIN_TEXT_CONFIDENCE = 60;
/** Print this much larger than usual is likely the name or the logo. */
const LARGE_PRINT = 1.3;

function printHeight({ words }: OcrLine): number {
  return median(words.map((word) => word.height));
}

// --- Vocabulary ------------------------------------------------------------

const ROLE =
  /\b(?:c[etfomi]o|[as]?vp|vice president|president|director|manager|engineer|developer|(?:co-?)?founder|partner|owner|proprietor|consultant|analyst|designer|architect|executive|officer|lead|head|chief|specialist|associate|assistant|coordinator|advis[eo]r|representative|secretary|professor|surgeon|physician|dentist|advocate|attorney|accountant|agent|broker|realtor|intern|trainee|administrator|scientist|editor|producer|supervisor|technician|principal|chair(?:man|woman|person)|strategist|planner|photographer)\b/i;

const DEPARTMENT =
  /\b(?:sales|marketing|engineering|operations|finance|human resources|hr|business development|procurement|logistics|product|support|accounts|administration|research)\b/i;

const CREDENTIALS =
  /^(?:(?:ph\.?\s?d|m\.?d|mbbs|m\.?b\.?a|m\.?s|b\.?e|b\.?tech|m\.?tech|b\.?com|m\.?com|cpa|cfa|pmp|esq|j\.?d|f?ca|ll\.?[bm]|r\.?n|dds)\.?[\s,]*)+$/i;

const LEGAL_SUFFIX =
  /\b(?:pvt|private limited|ltd|limited|llp|llc|inc|incorporated|corp|corporation|gmbh|plc|pty|s\.a|b\.v|pte|co)\b\.?/i;

const COMPANY_WORD =
  /\b(?:technolog(?:y|ies)|solutions?|systems?|software|group|industr(?:y|ies)|labs?|laboratories|studios?|bank|hospitals?|clinic|university|college|institute|school|enterprises?|consult(?:ing|ancy)|services|traders|trading|realty|foods?|motors|agency|associates|partners|architects|ventures|capital|holdings|media|pharma(?:ceuticals)?|electronics|electricals?|constructions?|builders|exports?|textiles|logistics|networks?|digital|international|global|works|company|foundation|hotels?|restaurant|cafe|insurance|energy|interiors|jewellers|jewelers)\b/i;

const ADDRESS_WORD =
  /\b(?:street|road|rd|avenue|ave|boulevard|blvd|floor|flr|suite|nagar|marg|lane|sector|highway|hwy|p\.?\s?o\.? box|pin ?code|colony|industrial (?:area|estate)|opp|near|bldg|apartment|apt)\b/i;

/** Also surnames or company words, so they only count next to a number. */
const ADDRESS_WORD_WITH_NUMBER =
  /\b(?:st|park|cross|main|block|phase|towers?|building|plaza|layout|drive|dr|way|court|square|house|plot|unit)\b/i;

const FREE_MAIL =
  /^(?:gmail|googlemail|yahoo|ymail|outlook|hotmail|live|msn|icloud|me|aol|proton|protonmail|rediffmail|zoho|gmx|mail|fastmail|yandex|qq|163|126|rocketmail|btinternet|comcast|verizon|att)$/;

const COMMON_ENDING =
  /\.(?:com|net|org|io|ai|dev|app|tech|biz|info|co|in|us|uk|de|eu|fr|ca|au|sg|ae|nl|es|it|ch|design|studio|agency)$/;

const SOCIAL_HOST =
  /(?:^|\.)(?:linkedin|facebook|instagram|twitter|x|youtube|t|wa|github)\.(?:com|me|be)$/;

const HONORIFIC = /^(?:dr|mr|mrs|ms|miss|prof|er|adv|shri|smt|sir)\b\.?\s/i;

const NAME_PARTICLE = /^(?:de|da|di|del|la|van|von|der|den|bin|binti|al|el|ibn|dos)$/i;

// --- Splitting and cleaning ------------------------------------------------

function splitSegments(raw: string): string[] {
  return raw
    .normalize("NFKC")
    .split(/\r?\n|\t+| {3,}|\s[|•·]\s/)
    .map((part) => part.replace(/\s+/g, " ").trim())
    .flatMap(splitRole)
    .filter(Boolean);
}

/** "Sarah Chen, VP Engineering" and "Director, Acme Corp" hold two fields each. */
function splitRole(text: string): string[] {
  const match = /^([^,]+?)(?:,\s*|\s+[-–—]\s+)(.+)$/.exec(text);
  if (!match) return [text];
  const [, left = "", right = ""] = match;
  if (/\d|@/.test(text)) return [text];
  return ROLE.test(left) || ROLE.test(right) || CREDENTIALS.test(right) ? [left, right] : [text];
}

/** Removes contact labels ("Email:", "M:") and stray OCR marks around the text. */
function cleanLine(text: string): string {
  return text
    .replace(
      /(?:^|(?<=[\s,;/|]))(?:e-?mail|mail|website|web|url|telephone|tel|phone|ph|mobile|mob|cell|fax|whatsapp|office|direct|[etmpfwo])\s*(?:no\.?)?\s*[:.]+(?=\s|$)/gi,
      " ",
    )
    .replace(/^[^\p{L}\p{N}]+/u, "")
    .replace(/[^\p{L}\p{N}.)]+$/u, "")
    // The full stop of "Limited." goes; the one of "Ltd." stays.
    .replace(/(?<=\p{L}{5})\.$/u, "")
    .replace(/\s+/g, " ")
    .trim();
}

function takeOut(segment: Segment, found: string): void {
  segment.text = segment.text.replace(found, " ");
  segment.hasContact = true;
}

// --- Email, website, phone -------------------------------------------------

const EMAIL_STRICT = /[a-z0-9._%+-]+@(?:[a-z0-9-]+\.)+[a-z]{2,}/i;
/** Allows the gaps and commas OCR tends to introduce: "priya @ acme,com". */
const EMAIL_LOOSE =
  /[a-z0-9._%+-]+\s?@\s?[a-z0-9-]+(?:\s?[.,]\s?[a-z0-9-]+)*?\s?[.,]\s?[a-z]{2,}\b(?!\s?\.\s?[a-z]{2,})/i;

function extractEmail(segments: Segment[]): string {
  let first = "";
  for (const pattern of [EMAIL_STRICT, EMAIL_LOOSE]) {
    for (const segment of segments) {
      for (let match = pattern.exec(segment.text); match; match = pattern.exec(segment.text)) {
        takeOut(segment, match[0]);
        first ||= match[0].replace(/\s/g, "").replace(/,/g, ".").replace(/^\.+/, "").toLowerCase();
      }
    }
  }
  return first;
}

const WEBSITE_PREFIXED =
  /(?:https?\s?:\s?\/\/\s?(?:www\s?[.,]\s?)?|www(?:\s?[.,]\s?|\s))[a-z0-9-]+(?:[.,][a-z0-9-]+)*[.,][a-z]{2,}(?:\/[^\s,;]*)?/i;
/** Two characters before the dot keeps degrees such as "B.Tech" and "M.Com" out. */
const WEBSITE_BARE =
  /(?<![\w.@-])[a-z0-9][a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|in|org|net|io|co|ai|dev|app|tech|biz|info|me|us|uk|de|eu|fr|ca|au|sg|ae|design|studio|agency|xyz|online|store|shop|cloud)\b(?:\/[^\s,;]*)?/i;

function extractWebsite(segments: Segment[]): string {
  let first = "";
  for (const pattern of [WEBSITE_PREFIXED, WEBSITE_BARE]) {
    for (const segment of segments) {
      for (let match = pattern.exec(segment.text); match; match = pattern.exec(segment.text)) {
        takeOut(segment, match[0]);
        const url = normaliseWebsite(match[0]);
        if (!SOCIAL_HOST.test(url.split("/")[0]!)) first ||= url;
      }
    }
  }
  return first;
}

function normaliseWebsite(found: string): string {
  const [host = "", ...path] = found
    .replace(/^https?\s?:\s?\/\/\s?/i, "")
    .replace(/^www[\s.,]+/i, "www.")
    .split("/");
  const cleanHost = host.replace(/,/g, ".").toLowerCase();
  return [cleanHost, ...path].join("/").replace(/[/.]+$/, "");
}

const PHONE = /\(?\+?\s?\(?\d[\d\s().–-]{5,}\d/g;

function extractPhone(segments: Segment[]): string {
  let best = "";
  let bestScore = 0;

  for (const segment of segments) {
    const text = fixDigits(segment.text);
    const isAddress = looksLikeAddress(text);
    let labelStart = 0;

    for (const match of text.matchAll(PHONE)) {
      const label = text.slice(labelStart, match.index).toLowerCase();
      labelStart = match.index + match[0].length;

      const digits = match[0].replace(/\D/g, "").length;
      const isLabelled = /\b(?:tel|telephone|phone|ph|mobile|mob|cell|whatsapp|office|direct|call|[tmpo])\b/.test(label);
      const hasPlus = match[0].includes("+");

      if (digits > 15 || digits < (isLabelled ? 7 : 8)) continue;
      if (/\b(?:gst|gstin|cin|pan|vat|reg|regn|registration|licen[cs]e|iso)\b/.test(label)) continue;
      // US ZIP+4, or a house number running into a postcode
      if (/^\d{5}-\d{4}$/.test(match[0])) continue;
      if (isAddress && !isLabelled && !hasPlus && digits < 10) continue;

      segment.hasContact = true;
      segment.text = segment.text.replace(segment.text.slice(match.index, labelStart), (s) =>
        " ".repeat(s.length),
      );
      if (/\b(?:fax|f)\b/.test(label)) continue;

      let score = 1;
      if (/\b(?:mobile|mob|cell|whatsapp|m)\b/.test(label)) score += 3;
      else if (isLabelled) score += 1;
      if (hasPlus) score += 1;
      if (score > bestScore) {
        bestScore = score;
        best = formatPhone(match[0]);
      }
    }
  }
  return best;
}

/** Fixes letters OCR reads inside numbers: "98O12 l2345". Length is unchanged. */
function fixDigits(text: string): string {
  return text
    .replace(/(?<=\d[\s-]?)[oO](?=[\s-]?[\doO])/g, "0")
    .replace(/(?<=\d)[lI|](?=\d)|(?<=\d[\s-])[lI](?=\d)/g, "1");
}

function formatPhone(found: string): string {
  const phone = found.replace(/\s+/g, " ").trim();
  const balanced = phone.split("(").length === phone.split(")").length;
  return balanced ? phone : phone.replace(/[()]/g, "").trim();
}

// --- Name and company ------------------------------------------------------

function findLabelled(lines: Line[], label: RegExp): string {
  const line = lines.find(({ text }) => label.test(text));
  return line ? line.text.replace(label, "") : "";
}

function pickName(lines: Line[], email: string, domain: string): number {
  const localPart = email.split("@")[0] ?? "";
  return pickBest(lines, 3, ({ text, hasContact, confidence, size }, index) => {
    if (confidence < MIN_TEXT_CONFIDENCE) return 0;
    if (!isNameShaped(text) || isNoiseLine(text) || ROLE.test(text) || looksLikeAddress(text)) {
      return 0;
    }

    const words = text.replace(HONORIFIC, "").toLowerCase().split(/[\s.]+/).filter(Boolean);
    const emailParts = localPart.split(/[^\p{L}]+/u);
    const inEmail =
      words.some((word) => word.length >= 3 && localPart.includes(word)) ||
      words.every((word) => emailParts.includes(word));

    let score = words.length >= 2 ? 3 : 1;
    if (isScrap(text)) score -= 2;
    if (inEmail) score += 4;
    // One large word alone is as likely to be the logo.
    if (size >= LARGE_PRINT && words.length >= 2) score += 2;
    if (HONORIFIC.test(text)) score += 3;
    const next = lines[index + 1];
    if (next && ROLE.test(next.text)) score += 3;
    if (LEGAL_SUFFIX.test(text)) score -= 5;
    if (COMPANY_WORD.test(text)) score -= 3;
    if (DEPARTMENT.test(text)) score -= 3;
    if (!inEmail && matchesDomain(text, domain)) score -= 4;
    if (hasContact) score -= 1;
    return score;
  });
}

function pickCompany(lines: Line[], nameIndex: number, name: string, domain: string): string {
  const best = pickBest(lines, 3, ({ text, confidence }, index) => {
    if (index === nameIndex || text === name || confidence < MIN_TEXT_CONFIDENCE) return 0;
    const onDomain = matchesDomain(text, domain);
    if (isNoiseLine(text, onDomain)) return 0;
    let score = 0;
    if (LEGAL_SUFFIX.test(text)) score += 5;
    if (COMPANY_WORD.test(text)) score += 3;
    if (onDomain) score += 4;
    if (ROLE.test(text)) score -= 4;
    if (DEPARTMENT.test(text)) score -= 1;
    if (looksLikeAddress(text)) score -= 4;
    if (text.split(" ").length > 6) score -= 3;
    return score;
  });
  if (best >= 0) return lines[best]!.text;

  // No clear signal: a short heading above the contact details is often the logo.
  const firstDetail = lines.findIndex((line) => line.hasContact || looksLikeAddress(line.text));
  const heading = lines.find(
    ({ text, confidence }, index) =>
      confidence >= MIN_TEXT_CONFIDENCE &&
      index !== nameIndex &&
      text !== name &&
      (firstDetail < 0 || index < firstDetail) &&
      isNameShaped(text) &&
      !isScrap(text) &&
      !isNoiseLine(text, matchesDomain(text, domain)) &&
      !ROLE.test(text) &&
      !DEPARTMENT.test(text) &&
      !CREDENTIALS.test(text),
  );
  return heading?.text ?? "";
}

/** Index of the highest-scoring line (earliest on a tie), or -1 below the minimum. */
function pickBest(
  lines: Line[],
  minimum: number,
  scoreLine: (line: Line, index: number) => number,
): number {
  let best = -1;
  let bestScore = minimum - 1;
  lines.forEach((line, index) => {
    const score = scoreLine(line, index);
    if (score > bestScore) {
      best = index;
      bestScore = score;
    }
  });
  return best;
}

/** One to five capitalised words with no digits or commas. */
function isNameShaped(text: string): boolean {
  const words = text.split(" ");
  return (
    words.length <= 5 &&
    words.every(
      (word, i) => /^\p{Lu}[\p{L}\p{M}'’.-]*$/u.test(word) || (i > 0 && NAME_PARTICLE.test(word)),
    )
  );
}

/** Text such as "SE I", which needs more than its shape to count as a name. */
function isScrap(text: string): boolean {
  return !/\p{L}{3}/u.test(text);
}

function looksLikeAddress(text: string): boolean {
  return ADDRESS_WORD.test(text) || (/\d/.test(text) && ADDRESS_WORD_WITH_NUMBER.test(text));
}

/** "acme" from "www.acme.co.in"; empty for free mail providers. */
function companyDomainLabel(website: string, email: string): string {
  const host = website.split("/")[0] || email.split("@")[1] || "";
  const labels = host.split(".").slice(0, -1);
  while (labels.length > 1 && /^(?:co|com|org|net|ac|gov|edu)$/.test(labels.at(-1)!)) labels.pop();
  const label = labels.at(-1) ?? "";
  return FREE_MAIL.test(label) ? "" : label.replace(/-/g, "");
}

function matchesDomain(text: string, domain: string): boolean {
  if (domain.length < 2) return false;
  const words: string[] = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const compact = words.join("");
  const initials = words.map((word) => word[0]).join("");
  return (
    words.includes(domain) ||
    (domain.length >= 4 && compact.includes(domain)) ||
    (compact.length >= 4 && domain.includes(compact)) ||
    (domain.length >= 3 && initials.startsWith(domain))
  );
}
