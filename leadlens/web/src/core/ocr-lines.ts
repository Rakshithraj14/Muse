/** A word with Tesseract's own confidence, 0 to 100, and its height in pixels. */
export interface OcrWord {
  text: string;
  confidence: number;
  height: number;
}

export interface OcrLine {
  words: OcrWord[];
}

/** The part of Tesseract's block output that is used here. */
interface TesseractBlock {
  paragraphs: Array<{
    lines: Array<{
      words: Array<{ text: string; confidence: number; bbox: { x0: number; y0: number; x1: number; y1: number } }>;
    }>;
  }>;
}

/** A gap this many times the print height separates two columns, not two words. */
const COLUMN_GAP = 1.5;

/** A label stays with the number after it, however wide the gap: "Fax:      080 2345". */
const CONTACT_LABEL =
  /^(?:e-?mail|mail|web|website|tel|telephone|phone|ph|mobile|mob|cell|fax|whatsapp|office|direct|[etmpfwo])[:.]*$|:$/i;

/** Text side by side, such as a name and a logo, comes out as separate lines. */
export function linesFromBlocks(blocks: ReadonlyArray<TesseractBlock> | null): OcrLine[] {
  return (blocks ?? [])
    .flatMap((block) => block.paragraphs)
    .flatMap((paragraph) => paragraph.lines)
    .flatMap((line) => {
      const columns: OcrLine[] = [];
      // Of the whole line, because a dash or a dot is only a few pixels tall.
      const lineHeight = median(line.words.map(({ bbox }) => bbox.y1 - bbox.y0));
      let previous: { text: string; end: number } | null = null;
      for (const { text, confidence, bbox } of line.words) {
        // The shorter side, as Tesseract may still read a sideways line in place.
        const height = Math.min(bbox.y1 - bbox.y0, bbox.x1 - bbox.x0);
        const isNewColumn =
          !previous ||
          (bbox.x0 - previous.end > COLUMN_GAP * lineHeight && !CONTACT_LABEL.test(previous.text));
        if (isNewColumn) columns.push({ words: [] });
        columns.at(-1)!.words.push({ text, confidence, height });
        previous = { text, end: bbox.x1 };
      }
      return columns;
    });
}

/** Words below this are usually logos, QR codes or background texture. */
const MIN_WORD_CONFIDENCE = 50;

/**
 * Parts of a phone number, email or website. Tesseract often reports next to no
 * confidence in these even when every character is right, so they are kept here and
 * judged later by pattern and by comparing two readings.
 */
const CONTACT_LIKE = /@|^\(?\+?\d[\d().-]*$|^(?:www|https?)\b|\w\.(?:com|net|org|in|io|co)\b/i;

/**
 * An unsure word that may still be part of a name or number. It is kept, so that the
 * low confidence empties the field; dropping it would leave half a name that looks sure.
 */
const MAYBE_REAL = /^\p{Lu}\p{L}{2,}[.,]?$|\d.*\d/u;

/** Symbols that OCR pulls out of QR codes, borders and texture, never names. */
const JUNK_SYMBOL = /[#$%^~`=<>[\]{}\\|_@*]/;
/** Internal ! or ? between word characters is OCR noise (trailing ones are stripped later). */
const INTERNAL_BANG_QUERY = /[\p{L}\p{N}][!?][\p{L}\p{N}]/u;
/** Latin vowels including non-decomposing Nordic/ligature letters (after NFD strips marks). */
const LATIN_VOWEL = /[aeiouyøæœ]/i;
/** Six or more consecutive Latin consonants (allows Northwind, Schmidt, Schwartz). */
const CONSONANT_RUN = /[bcdfghjklmnpqrstvwxz]{6,}/i;
/** Same letter 3+ times in a row (exact III / IEEE are exempted below). */
const REPEATED_CHAR = /(\p{L})\1{2,}/iu;
/** Short 2-letter pattern repeated 3+ times, like "ililil" or "mnmnmn". */
const REPEATED_PAIR = /(\p{L}{2})\1{2,}/iu;
/** Alternating case soup like "aBcDeF", "AbCdE" or "qWxRtY" (allows DeLaCruz, McGrawHill). */
const ALTERNATING_CASE = /[a-z][A-Z][a-z][A-Z][a-z]|[A-Z][a-z][A-Z][a-z][A-Z]/;
/** Alternating digit-letter soup like "A1B2", "1a2b", "X1Y2Z3" (allows 3M, B2B, 24x7). */
const DIGIT_LETTER_SOUP = /\p{L}\d+\p{L}\d|\d\p{L}+\d\p{L}/u;
/** Letters absent from common short vowelless acronyms (HDFC, HSBC, KPMG, TCS, HCL). */
const RARE_ACRONYM_LETTER = /[qxz]/i;
/** Internal runs of repeated punctuation like "X---Y" or "K..L". */
const INTERNAL_PUNCT_SOUP = /[.'’-]{2,}/;
/** Same token repeated 3+ times across the whole line ("Abc Abc Abc"). */
const REPEATED_WORDS = /^(\S+)(?:\s+\1){2,}$/i;
/** Abbreviations, suffixes and acronyms that legitimately lack vowels. */
const VOWELLESS_OK =
  /^(?:pvt|ltd|llp|llc|plc|gmbh|mr|mrs|ms|dr|smt|sr|jr|st|rd|hr|vp|ph|mbbs|llb|llm|pmp|rn|md|dds|bldg|mgmt|dept|pwc|tcs|hcl|dhl|bmw|bbc|cnn|hdfc|hsbc|kpmg|bsnl|ntpc|cnbc|iii|ieee|s&p|l&t|m&m|p&g|r&d|j&j|h&m|d&b|b&h)$/i;

/** Drops noise from the ends of each line, and lines that are nothing else. */
export function dropNoise(lines: ReadonlyArray<OcrLine>): OcrLine[] {
  return lines
    .map(({ words }) => {
      if (!words.some((word) => isReliable(word) && !isHardNoiseWord(word.text))) {
        return { words: [] };
      }
      const hasContact = words.some((word) => CONTACT_LIKE.test(word.text));
      if (!hasContact && isVowellessSoupLine(words.filter(isReliable).map((w) => w.text).join(" "), true)) {
        return { words: [] };
      }
      const keep = words.map(
        (word) => !isHardNoiseWord(word.text) && (isReliable(word) || MAYBE_REAL.test(word.text)),
      );
      const trimmed = words.slice(keep.indexOf(true), keep.lastIndexOf(true) + 1);
      if (!hasContact) {
        const text = trimmed.map((word) => word.text).join(" ");
        const droppedHardNoise = words.some((word) => isHardNoiseWord(word.text));
        if (isVowellessSoupLine(text, true) || (droppedHardNoise && hasLowLetterRatio(text))) {
          return { words: [] };
        }
      }
      return { words: trimmed };
    })
    .filter(({ words }) => words.length > 0);
}

/**
 * True for a single token that is unmistakably OCR gibberish (QR modules, table texture,
 * repeated runs, embedded junk symbols, alternating digit/letter or case soup).
 */
export function isHardNoiseWord(raw: string): boolean {
  if (CONTACT_LIKE.test(raw)) return false;
  const core = raw.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
  if (!core || VOWELLESS_OK.test(core)) return false;
  if (JUNK_SYMBOL.test(core) || INTERNAL_BANG_QUERY.test(core)) return true;
  if (DIGIT_LETTER_SOUP.test(core)) return true;
  if (REPEATED_CHAR.test(core) || REPEATED_PAIR.test(core)) return true;
  if (ALTERNATING_CASE.test(core)) return true;

  for (const part of core.split(/['’.-]+/)) {
    const stripped = toLatinBase(part);
    if (!/^[a-zøæœ]+$/i.test(stripped)) continue;
    if (CONSONANT_RUN.test(stripped)) return true;
    if (LATIN_VOWEL.test(stripped)) continue;
    if (stripped.length >= 5) return true;
    if (stripped.length === 4) {
      if (stripped !== stripped.toUpperCase()) return true;
      if ((stripped.match(/[qxz]/gi) ?? []).length >= 2) return true;
    }
    if (stripped.length === 3 && (stripped.match(/[qxz]/gi) ?? []).length >= 2) return true;
  }
  return false;
}

/**
 * True when a cleaned line looks like OCR noise rather than a person's name or company.
 * `allowVowelless` exempts short vowelless acronyms when they match the email/website domain.
 */
export function isNoiseLine(raw: string, allowVowelless = false): boolean {
  const text = raw.trim();
  if (!text) return true;
  const words = text.split(/\s+/);
  if (words.some(isHardNoiseWord)) return true;
  if (hasLowLetterRatio(text)) return true;
  if (INTERNAL_PUNCT_SOUP.test(text) || REPEATED_WORDS.test(text)) return true;
  if (!allowVowelless && isVowellessSoupLine(text, false)) return true;
  return false;
}

function hasLowLetterRatio(text: string): boolean {
  const letters = (text.match(/\p{L}/gu) ?? []).length;
  const content = (text.match(/[\p{L}\p{N}#$%^~`=<>[\]{}\\|_@*]/gu) ?? []).length;
  return content > 0 && letters / content < 0.6;
}

function isVowellessSoupLine(text: string, multiOnly: boolean): boolean {
  const words = text
    .split(/[\s'’.-]+/)
    .map((word) => word.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, ""))
    .filter((word) => word.length >= 3 && !VOWELLESS_OK.test(word))
    .map(toLatinBase)
    .filter((word) => /^[a-zøæœ]+$/i.test(word));
  if (words.length === 0) return false;
  if (!words.every((word) => !LATIN_VOWEL.test(word))) return false;
  if (words.length >= 2) return true;
  if (multiOnly) return false;

  const only = words[0]!;
  if (only.length >= 5) return true;
  if (only.length === 4) return only !== only.toUpperCase() || RARE_ACRONYM_LETTER.test(only);
  return only.length === 3 && (only.match(/[qxz]/gi) ?? []).length >= 2;
}

function toLatinBase(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").replace(/ß/g, "ss");
}

function isReliable({ text, confidence }: OcrWord): boolean {
  if (!/[\p{L}\p{N}]/u.test(text)) return false;
  return confidence >= MIN_WORD_CONFIDENCE || CONTACT_LIKE.test(text);
}

/**
 * How sure Tesseract is of the least certain word that makes up `value`, or 0 when
 * the value is not on one line. Spacing, punctuation and O/0 or l/|/1 swaps are ignored,
 * because the parser may have corrected those.
 */
export function confidenceIn(value: string, lines: ReadonlyArray<OcrLine>): number {
  const key = normalise(value);
  if (!key) return 0;
  let best = 0;
  for (const { words } of lines) {
    let joined = "";
    const spans = words.map((word) => {
      const start = joined.length;
      joined += normalise(word.text);
      return { start, end: joined.length, confidence: word.confidence };
    });
    const at = joined.indexOf(key);
    if (at < 0) continue;
    const used = spans.filter(({ start, end }) => end > at && start < at + key.length);
    best = Math.max(best, Math.min(...used.map(({ confidence }) => confidence)));
  }
  return best;
}

function normalise(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\|/g, "1")
    .replace(/[^\p{L}\p{N}]/gu, "")
    .replace(/o/g, "0")
    .replace(/[li]/g, "1");
}

export function median(values: number[]): number {
  return [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
}
