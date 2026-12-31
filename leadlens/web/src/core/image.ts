export interface Size {
  width: number;
  height: number;
}

/** Scales a size down so its longer edge is at most maxEdge. Never scales up. */
export function fitWithin({ width, height }: Size, maxEdge: number): Size {
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** Longest data URL kept with a lead, in characters. */
export const MAX_THUMBNAIL_LENGTH = 24_000;

/** Best quality first; each step gives a smaller file than the one before. */
const THUMBNAIL_STEPS: ReadonlyArray<{ maxEdge: number; quality: number }> = [
  { maxEdge: 360, quality: 0.75 },
  { maxEdge: 360, quality: 0.55 },
  { maxEdge: 280, quality: 0.5 },
  { maxEdge: 200, quality: 0.4 },
];

/**
 * Returns the first JPEG data URL that fits the limit, or undefined if none does.
 * `encode` draws the photo at the given size; it is passed in so this runs without a DOM.
 */
export function encodeThumbnail(
  source: Size,
  encode: (size: Size, quality: number) => string,
  maxLength = MAX_THUMBNAIL_LENGTH,
): string | undefined {
  for (const { maxEdge, quality } of THUMBNAIL_STEPS) {
    const dataUrl = encode(fitWithin(source, maxEdge), quality);
    // Browsers return "data:," when a canvas cannot be encoded.
    if (dataUrl.startsWith("data:image/") && dataUrl.length <= maxLength) return dataUrl;
  }
  return undefined;
}
