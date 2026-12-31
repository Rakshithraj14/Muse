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

/** Drops noise from the ends of each line, and lines that are nothing else. */
export function dropNoise(lines: ReadonlyArray<OcrLine>): OcrLine[] {
  return lines
    .map(({ words }) => {
      if (!words.some(isReliable)) return { words: [] };
      const keep = words.map((word) => isReliable(word) || MAYBE_REAL.test(word.text));
      return { words: words.slice(keep.indexOf(true), keep.lastIndexOf(true) + 1) };
    })
    .filter(({ words }) => words.length > 0);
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
