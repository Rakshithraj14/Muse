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

/** Share of the largest possible frame that is used until the user changes it. */
export const DEFAULT_CROP_SCALE = 0.92;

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
