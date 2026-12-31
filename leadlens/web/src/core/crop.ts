import type { Size } from "./image";

/** A region in image pixels. */
export interface Rect extends Size {
  x: number;
  y: number;
}

/**
 * Width over height of the crop frame. Business cards run from 1.54 (85 x 55 mm)
 * to 1.75 (3.5 x 2 in); this suits the taller ones and leaves the rest a small margin.
 */
export const CARD_RATIO = 1.6;

/** Event badges hang upright: 3 x 4 in is 0.75 and 4 x 6 in is 0.67. */
export const BADGE_RATIO = 0.7;

export type Orientation = "landscape" | "portrait";

/** Chooses portrait (badge) or landscape (card) from an image's aspect ratio. */
export function detectOrientation(image: Size): Orientation {
  return image.height > image.width ? "portrait" : "landscape";
}

/** Returns the crop ratio that matches the given orientation. */
export function ratioForOrientation(orientation: Orientation): number {
  return orientation === "portrait" ? BADGE_RATIO : CARD_RATIO;
}

/** Picks the card or badge crop ratio automatically from the image dimensions. */
export function adaptiveCropRatio(image: Size): number {
  return ratioForOrientation(detectOrientation(image));
}

/** Flips between landscape and portrait orientations. */
export function flipOrientation(orientation: Orientation): Orientation {
  return orientation === "portrait" ? "landscape" : "portrait";
}

/** Share of the largest possible frame that is used until the user changes it. */
export const DEFAULT_CROP_SCALE = 0.92;

/** Smallest frame the user can choose. */
export const MIN_CROP_SCALE = 0.3;

/** The largest frame of the given shape that fits the image, times `scale`, in the middle. */
export function centredCardRect(
  image: Size,
  scale = DEFAULT_CROP_SCALE,
  ratio = CARD_RATIO,
): Rect {
  const width = Math.min(image.width, image.height * ratio) * scale;
  const height = width / ratio;
  return { x: (image.width - width) / 2, y: (image.height - height) / 2, width, height };
}

export interface Frame {
  orientation: Orientation;
  scale: number;
  rect: Rect;
}

/** Where the crop frame starts: around the card if it was found, otherwise in the middle. */
export function startingFrame(image: Size, card: Rect | null): Frame {
  const orientation = detectOrientation(card ?? image);
  const ratio = ratioForOrientation(orientation);
  if (!card) {
    const rect = centredCardRect(image, DEFAULT_CROP_SCALE, ratio);
    return { orientation, scale: DEFAULT_CROP_SCALE, rect };
  }
  const largest = centredCardRect(image, 1, ratio);
  const needed = Math.max(card.width / largest.width, card.height / largest.height);
  const scale = clamp(needed * 1.03, MIN_CROP_SCALE, 1);
  return { orientation, scale, rect: scaleRect(card, scale, image, ratio) };
}

/** Moves the frame, stopping at the image edges. */
export function moveRect(rect: Rect, dx: number, dy: number, image: Size): Rect {
  return {
    ...rect,
    x: clamp(rect.x + dx, 0, image.width - rect.width),
    y: clamp(rect.y + dy, 0, image.height - rect.height),
  };
}

/** Resizes the frame around its own centre, then moves it back inside the image if needed. */
export function scaleRect(rect: Rect, scale: number, image: Size, ratio = CARD_RATIO): Rect {
  const { width, height } = centredCardRect(image, scale, ratio);
  const x = rect.x + (rect.width - width) / 2;
  const y = rect.y + (rect.height - height) / 2;
  return moveRect({ x, y, width, height }, 0, 0, image);
}

/** Whole pixels inside the image, at least one in each direction. */
export function toPixels(rect: Rect, image: Size): Rect {
  const x = clamp(Math.round(rect.x), 0, image.width - 1);
  const y = clamp(Math.round(rect.y), 0, image.height - 1);
  return {
    x,
    y,
    width: clamp(Math.round(rect.width), 1, image.width - x),
    height: clamp(Math.round(rect.height), 1, image.height - y),
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
