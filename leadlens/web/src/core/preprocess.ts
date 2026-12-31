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

/** Perceived brightness, 0 to 255 (Rec. 601). */
export function luminance(red: number, green: number, blue: number): number {
  return Math.round(0.299 * red + 0.587 * green + 0.114 * blue);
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

/** Turns RGBA pixels into grayscale with full contrast. Changes the array in place. */
export function enhancePixels(rgba: Uint8ClampedArray): void {
  const histogram = new Uint32Array(256);
  for (let i = 0; i < rgba.length; i += 4) {
    const gray = luminance(rgba[i]!, rgba[i + 1]!, rgba[i + 2]!);
    rgba[i] = gray;
    histogram[gray]!++;
  }

  const levels = findLevels(histogram);
  for (let i = 0; i < rgba.length; i += 4) {
    const value = stretch(rgba[i]!, levels);
    rgba[i] = value;
    rgba[i + 1] = value;
    rgba[i + 2] = value;
  }
}
