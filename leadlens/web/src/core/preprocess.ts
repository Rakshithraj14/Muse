import type { GrayImage } from "./gray-image";
import type { Size } from "./image";

/**
 * Crops narrower than this are enlarged. Tested on a real card: 500 px crops read
 * better at this width, and going wider made Tesseract misread more, not less.
 */
const OCR_WIDTH = 1000;
/** Enlarging further adds blur and reading time, not detail. */
const MAX_UPSCALE = 3;

/** Share of pixels at each end treated as glare or shadow and clipped. */
const CLIP_SHARE = 0.01;
/** Below this brightness range the image is close to blank; stretching only adds noise. */
const MIN_RANGE = 16;

export interface Levels {
  black: number;
  white: number;
}

/** Size to read an image at: small images are enlarged, others keep their size. */
export function ocrSize({ width, height }: Size): Size {
  const scale = Math.min(MAX_UPSCALE, Math.max(1, OCR_WIDTH / width));
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

/**
 * Long edge to read a cut-out card at. A card is about 90 mm long, so "full" is close
 * to the 300 dpi Tesseract is made for; "orient" is the smallest that reads fine print.
 */
const CARD_EDGE = { orient: 800, full: 1100 };

/** Size to read a cut-out card at, or to try the turns of a whole photo at. */
export function cardSize({ width, height }: Size, pass: keyof typeof CARD_EDGE): Size {
  const scale = Math.min(MAX_UPSCALE, CARD_EDGE[pass] / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** Brightness that should become black and white, from a 256-entry histogram. */
export function findLevels(histogram: ArrayLike<number>, clipShare = CLIP_SHARE): Levels {
  let total = 0;
  for (let value = 0; value < 256; value++) total += histogram[value]!;
  const clip = total * clipShare;

  let black = 0;
  for (let seen = histogram[0]!; seen <= clip && black < 255; seen += histogram[black]!) black++;
  let white = 255;
  for (let seen = histogram[255]!; seen <= clip && white > 0; seen += histogram[white]!) white--;

  return white - black < MIN_RANGE ? { black: 0, white: 255 } : { black, white };
}

/** Spreads the range between the levels over 0 to 255. */
export function stretch(value: number, { black, white }: Levels): number {
  const scaled = Math.round(((value - black) * 255) / (white - black));
  return Math.max(0, Math.min(255, scaled));
}

/** A copy with full contrast. */
export function enhanceGray({ data, width, height }: GrayImage): GrayImage {
  const histogram = new Uint32Array(256);
  for (const value of data) histogram[value]!++;
  const levels = findLevels(histogram);
  return { data: data.map((value) => stretch(value, levels)), width, height };
}
