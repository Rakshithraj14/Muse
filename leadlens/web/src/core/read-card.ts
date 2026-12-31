import type { ContactFields } from "@leadlens/shared";
import { locateCard } from "./card-locate";
import type { Rect } from "./crop";
import { cropGray, resizeGray, rotateGray, type GrayImage, type Turn } from "./gray-image";
import { fitWithin, type Size } from "./image";
import { confidenceIn, dropNoise, type OcrLine } from "./ocr-lines";
import { inferCompany, parseCardLines } from "./ocr-parse";
import { cardSize, enhanceGray, ocrSize } from "./preprocess";

/** "orient" is a quick reading to find which way up the card is; "full" is the final one. */
export type Pass = "orient" | "full";

export type Recognize = (image: GrayImage, pass: Pass) => Promise<OcrLine[]>;

/** Tesseract's 0 to 100 confidence in each field; 0 for an empty one. */
export type FieldConfidence = Record<keyof ContactFields, number>;

export interface CardReading {
  fields: ContactFields;
  confidence: FieldConfidence;
  /** Clockwise turn that made the text upright. */
  turn: Turn;
  /** Whether the card was found and cut out of a larger photo. */
  located: boolean;
}

export const TESSERACT_PARAMETERS = {
  // Automatic layout, which skips QR codes better than treating the card as one block.
  tessedit_pageseg_mode: "3",
  // Off, because it reads some sideways text in place and hides which turn is right.
  textord_tabfind_vertical_text: "0",
  // Canvas images carry no resolution, and Tesseract's guess is far too low.
  user_defined_dpi: "300",
};

/** Upright first, as most photos are; upside down last, as it is the rarest. */
const TURNS: readonly Turn[] = [0, 90, 270, 180];

/** A reading this good is upright, so the other turns are not tried. */
const CLEAR_SCORE = 60;
/** With less than this in every direction, the crop was probably not the card. */
const POOR_SCORE = 20;

/**
 * Whole photos up to this long edge are tried at the smaller size, so that the full
 * reading is made at a clearly different one and does not just repeat its mistakes.
 */
const SMALL_PHOTO_EDGE = 1400;

/** Long edge a whole photo is read at. Only a card cut out of it gains from more. */
const WHOLE_EDGE = 2000;

/**
 * Least confidence for an email, phone or website, by whether both readings agree on it
 * (or, for a website, whether the email is on the same domain).
 * One wrong character makes these useless, so an unsure one is left for the user to type.
 */
const MIN_CONTACT_CONFIDENCE = { agreed: 50, single: 75 };

interface Candidate {
  turn: Turn;
  lines: OcrLine[];
  score: number;
}

/**
 * Reads the contact details on a photo of a card or badge, whichever way up it is.
 * `recognize` runs the OCR engine, so the same steps run in the browser and in Node.
 * `box` is where the card is, for callers that have already looked for it.
 */
export async function readCard(
  original: GrayImage,
  recognize: Recognize,
  box: Rect | null = locateCard(original),
): Promise<CardReading> {
  const photo = resizeGray(original, fitWithin(original, WHOLE_EDGE));
  let located = box !== null;
  let image = box ? cropGray(original, box) : photo;
  let best = await findTurn(image, located, recognize);

  if (located && best.score < POOR_SCORE) {
    const whole = await findTurn(photo, false, recognize);
    if (whole.score > best.score) {
      best = whole;
      image = photo;
      located = false;
    }
  }

  const upright = rotateGray(image, best.turn);
  const size = located ? cardSize(upright, "full") : ocrSize(upright);
  const full = dropNoise(await recognize(prepare(upright, size), "full"));
  const readings = [full, best.lines];

  // On a two-tone card only the light half may have been cut out, so look around it too.
  if (located && isIncomplete(full)) {
    const whole = rotateGray(photo, best.turn);
    readings.push(dropNoise(await recognize(prepare(whole, ocrSize(whole)), "full")));
  }
  return { ...combineReadings(...readings), turn: best.turn, located };
}

function isIncomplete(lines: ReadonlyArray<OcrLine>): boolean {
  const { name, company, phone, email } = parseCardLines(lines);
  return !name || !company || !(phone || email);
}

async function findTurn(
  image: GrayImage,
  located: boolean,
  recognize: Recognize,
): Promise<Candidate> {
  const isSmall = located || Math.max(image.width, image.height) <= SMALL_PHOTO_EDGE;
  const small = prepare(image, cardSize(image, isSmall ? "orient" : "full"));
  let best: Candidate | null = null;
  for (const turn of TURNS) {
    const lines = dropNoise(await recognize(rotateGray(small, turn), "orient"));
    const candidate = { turn, lines, score: scoreLines(lines) };
    if (!best || candidate.score > best.score) best = candidate;
    if (candidate.score >= CLEAR_SCORE) break;
  }
  return best!;
}

function prepare(image: GrayImage, size: Size): GrayImage {
  return enhanceGray(resizeGray(image, size));
}

/**
 * How much a reading looks like a card: letters in clearly read words, plus a bonus
 * for each contact detail. Text read sideways gives almost only short, unsure words.
 */
export function scoreLines(lines: ReadonlyArray<OcrLine>): number {
  const clean = dropNoise(lines);
  const letters = clean
    .flatMap(({ words }) => words)
    .filter(({ text, confidence }) => confidence >= 75 && /[\p{L}\p{N}]{3}/u.test(text))
    .reduce((total, { text }) => total + (text.match(/[\p{L}\p{N}]/gu)?.length ?? 0), 0);
  const { email, phone, website } = parseCardLines(clean);
  // Capped so that a contact detail is always needed to skip the other turns.
  return Math.min(letters, CLEAR_SCORE - 1) + 20 * [email, phone, website].filter(Boolean).length;
}

/**
 * Merges readings of the same card, most trusted first. Made at different sizes, they
 * rarely share a mistake: where two differ by a character or so, the surer one is right.
 * Where they found different details altogether, the more trusted reading decides.
 */
export function combineReadings(
  ...lineSets: ReadonlyArray<OcrLine>[]
): Pick<CardReading, "fields" | "confidence"> {
  const readings = lineSets.map((lines) => ({ lines, fields: parseCardLines(lines) }));
  const fields: ContactFields = { name: "", phone: "", email: "", company: "", website: "" };
  const confidence: FieldConfidence = { name: 0, phone: 0, email: 0, company: 0, website: 0 };

  for (const key of ["name", "company"] as const) {
    const reading = readings.find(
      (candidate) =>
        candidate.fields[key] && (key === "name" || candidate.fields.company !== fields.name),
    );
    if (!reading) continue;
    fields[key] = reading.fields[key];
    confidence[key] = confidenceIn(fields[key], reading.lines);
  }

  for (const key of ["phone", "email", "website"] as const) {
    const found = readings
      .filter((reading) => reading.fields[key])
      .map((reading) => ({
        value: reading.fields[key],
        confidence: confidenceIn(reading.fields[key], reading.lines),
      }));
    for (const { value } of found) {
      const versions = found.filter((other) => isSameDetail(value, other.value));
      const best = versions.reduce((a, b) => (b.confidence > a.confidence ? b : a));
      const agreed =
        versions.filter((other) => compact(other.value) === compact(best.value)).length > 1 ||
        (key === "website" && isOnDomain(best.value, fields.email));
      if (best.confidence < MIN_CONTACT_CONFIDENCE[agreed ? "agreed" : "single"]) continue;
      fields[key] = best.value;
      confidence[key] = best.confidence;
      break;
    }
  }

  if (!fields.company) {
    fields.company = inferCompany(fields);
    if (fields.company) confidence.company = Math.max(confidence.email, confidence.website);
  }
  return { fields, confidence };
}

/** Whether two values are readings of one detail, up to two misread characters. */
function isSameDetail(a: string, b: string): boolean {
  const [from, to] = [compact(a), compact(b)];
  let row = Array.from({ length: to.length + 1 }, (_, i) => i);
  for (let i = 1; i <= from.length; i++) {
    const next = [i];
    for (let j = 1; j <= to.length; j++) {
      const swap = row[j - 1]! + (from[i - 1] === to[j - 1] ? 0 : 1);
      next.push(Math.min(swap, row[j]! + 1, next[j - 1]! + 1));
    }
    row = next;
  }
  return row[to.length]! <= 2;
}

function isOnDomain(website: string, email: string): boolean {
  const domain = email.split("@")[1];
  const host = website.split("/")[0]!;
  return Boolean(domain) && (host === domain || host.endsWith(`.${domain}`));
}

function compact(value: string): string {
  return value.toLowerCase().replace(/[\s().-]/g, "");
}
