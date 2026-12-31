import type { Rect } from "./crop";
import type { Size } from "./image";

/** One brightness byte per pixel, row by row. */
export interface GrayImage extends Size {
  data: Uint8ClampedArray;
}

/** Clockwise turn, in degrees. */
export type Turn = 0 | 90 | 180 | 270;

/** Perceived brightness, 0 to 255 (Rec. 601). */
export function luminance(red: number, green: number, blue: number): number {
  return Math.round(0.299 * red + 0.587 * green + 0.114 * blue);
}

export function toGray(rgba: ArrayLike<number>, { width, height }: Size): GrayImage {
  const data = new Uint8ClampedArray(width * height);
  for (let i = 0, p = 0; i < data.length; i++, p += 4) {
    data[i] = luminance(rgba[p]!, rgba[p + 1]!, rgba[p + 2]!);
  }
  return { data, width, height };
}

/** Opaque RGBA pixels, as a canvas needs them. */
export function toRgba({ data }: GrayImage): Uint8ClampedArray<ArrayBuffer> {
  const rgba = new Uint8ClampedArray(data.length * 4);
  data.forEach((value, i) => rgba.set([value, value, value, 255], i * 4));
  return rgba;
}

/** The region must be whole pixels inside the image. */
export function cropGray(image: GrayImage, { x, y, width, height }: Rect): GrayImage {
  const data = new Uint8ClampedArray(width * height);
  for (let row = 0; row < height; row++) {
    const start = (y + row) * image.width + x;
    data.set(image.data.subarray(start, start + width), row * width);
  }
  return { data, width, height };
}

export function rotateGray(image: GrayImage, turn: Turn): GrayImage {
  if (turn === 0) return image;
  const { data: from, width: w, height: h } = image;
  const data = new Uint8ClampedArray(from.length);
  const width = turn === 180 ? w : h;
  const height = turn === 180 ? h : w;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [toX, toY] =
        turn === 90 ? [h - 1 - y, x] : turn === 180 ? [w - 1 - x, h - 1 - y] : [y, w - 1 - x];
      data[toY * width + toX] = from[y * w + x]!;
    }
  }
  return { data, width, height };
}

/** Bilinear when enlarging; averages the covered pixels when shrinking, so thin strokes survive. */
export function resizeGray(image: GrayImage, { width, height }: Size): GrayImage {
  if (width === image.width && height === image.height) return image;
  const across = resizeRows(image, width);
  return transpose(resizeRows(transpose(across), height));
}

/** How crisp the edges are, to compare frames of the same scene: mean squared Laplacian. */
export function sharpness({ data, width, height }: GrayImage): number {
  let total = 0;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const around = data[i - 1]! + data[i + 1]! + data[i - width]! + data[i + width]!;
      total += (4 * data[i]! - around) ** 2;
    }
  }
  return total / Math.max(1, (width - 2) * (height - 2));
}

function transpose({ data: from, width, height }: GrayImage): GrayImage {
  const data = new Uint8ClampedArray(from.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) data[x * height + y] = from[y * width + x]!;
  }
  return { data, width: height, height: width };
}

function resizeRows({ data: from, width: fromWidth, height }: GrayImage, width: number): GrayImage {
  const data = new Uint8ClampedArray(width * height);
  const step = fromWidth / width;
  const reach = Math.max(1, step);
  for (let x = 0; x < width; x++) {
    // Triangle filter centred on the source position of this pixel.
    const centre = (x + 0.5) * step - 0.5;
    const first = Math.max(0, Math.ceil(centre - reach));
    const last = Math.min(fromWidth - 1, Math.floor(centre + reach));
    const weights: number[] = [];
    let total = 0;
    for (let i = first; i <= last; i++) {
      const weight = Math.max(0, 1 - Math.abs(i - centre) / reach);
      weights.push(weight);
      total += weight;
    }
    for (let y = 0; y < height; y++) {
      let sum = 0;
      for (let i = first; i <= last; i++) sum += from[y * fromWidth + i]! * weights[i - first]!;
      data[y * width + x] = sum / total;
    }
  }
  return { data, width, height };
}
