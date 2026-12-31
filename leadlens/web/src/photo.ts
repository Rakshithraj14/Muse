import { locateCard } from "./core/card-locate";
import { toPixels, type Rect } from "./core/crop";
import { MAX_POSTER_LENGTH } from "./core/events";
import { sharpness, toGray, toRgba, type GrayImage } from "./core/gray-image";
import { encodeThumbnail, fitWithin, POSTER_STEPS, type Size } from "./core/image";

/**
 * Long edge kept of a photo. A card that spans only a third of it still has the
 * 1,100 pixels it is read at; more would strain the memory of cheaper phones.
 */
export const MAX_PHOTO_EDGE = 3200;
const PREVIEW_EDGE = 1200;

/** Video frames compared when the browser cannot take a real photo, and the time between them. */
const BURST_FRAMES = 4;
const BURST_GAP_MS = 120;
/** Side of the square, in the middle of the frame, that is checked for sharpness. */
const SHARPNESS_EDGE = 800;

export interface Photo {
  /** The whole photo. */
  canvas: HTMLCanvasElement;
  gray: GrayImage;
  /** Where the card is in the photo, or null if none stood out. */
  card: Rect | null;
  /** The card, or the whole photo if no card stood out. */
  previewUrl: string;
}

/**
 * The sharpest of a few video frames, for browsers that cannot take a real photo.
 * One frame alone is often caught while the hand moves or the camera refocuses.
 */
export async function photoFromVideo(video: HTMLVideoElement): Promise<Photo> {
  let best: { canvas: HTMLCanvasElement; score: number } | null = null;
  for (let frame = 0; frame < BURST_FRAMES; frame++) {
    if (frame > 0) await new Promise((resolve) => setTimeout(resolve, BURST_GAP_MS));
    const size = { width: video.videoWidth, height: video.videoHeight };
    // The camera may stop during the burst; the frames so far are still good.
    if (!size.width || !size.height) break;
    const canvas = draw(video, fitWithin(size, MAX_PHOTO_EDGE));
    const score = sharpness(grayFromCanvas(canvas, middleOf(canvas)));
    if (!best || score > best.score) best = { canvas, score };
  }
  if (!best) throw new Error("The camera has no picture.");
  return createPhoto(best.canvas);
}

export function cropPhoto({ canvas }: Photo, region: Rect): Photo {
  const part = toPixels(region, canvas);
  return createPhoto(draw(canvas, part, part));
}

/** The same photo, treated as one where no card was found. */
export function withoutCard(photo: Photo): Photo {
  return photo.card ? { ...photo, card: null, previewUrl: preview(photo.canvas, null) } : photo;
}

/** Opens a chosen file or a camera still. Throws if it cannot be decoded as an image. */
export async function photoFromFile(file: Blob): Promise<Photo> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const size = { width: image.naturalWidth, height: image.naturalHeight };
    if (!size.width || !size.height) throw new Error("The image has no size.");
    return createPhoto(draw(image, fitWithin(size, MAX_PHOTO_EDGE)));
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function canvasFromGray(image: GrayImage): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  getContext(canvas).putImageData(new ImageData(toRgba(image), image.width), 0, 0);
  return canvas;
}

export function createThumbnail({ canvas, card }: Photo): string | undefined {
  return encodeThumbnail(card ?? canvas, (size, quality) =>
    draw(canvas, size, card).toDataURL("image/jpeg", quality),
  );
}

/** The whole picture, small enough to keep with an event. Undefined if that is not possible. */
export function createPoster({ canvas }: Photo): string | undefined {
  return encodeThumbnail(
    canvas,
    (size, quality) => draw(canvas, size).toDataURL("image/jpeg", quality),
    MAX_POSTER_LENGTH,
    POSTER_STEPS,
  );
}

function createPhoto(canvas: HTMLCanvasElement): Photo {
  const gray = grayFromCanvas(canvas);
  const card = locateCard(gray);
  return { canvas, gray, card, previewUrl: preview(canvas, card) };
}

function preview(canvas: HTMLCanvasElement, card: Rect | null): string {
  return draw(canvas, fitWithin(card ?? canvas, PREVIEW_EDGE), card).toDataURL("image/jpeg", 0.85);
}

function middleOf({ width, height }: Size): Rect {
  const size = { width: Math.min(width, SHARPNESS_EDGE), height: Math.min(height, SHARPNESS_EDGE) };
  return toPixels({ x: (width - size.width) / 2, y: (height - size.height) / 2, ...size }, { width, height });
}

function grayFromCanvas(
  canvas: HTMLCanvasElement,
  { x, y, width, height }: Rect = { x: 0, y: 0, width: canvas.width, height: canvas.height },
): GrayImage {
  const { data } = getContext(canvas).getImageData(x, y, width, height);
  return toGray(data, { width, height });
}

/** Draws the source, or one region of it, at the given size. */
function draw(
  source: CanvasImageSource,
  { width, height }: Size,
  region?: Rect | null,
): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = getContext(canvas);
  // JPEG has no transparency; without this, clear areas of a PNG turn black.
  context.fillStyle = "#fff";
  context.fillRect(0, 0, width, height);
  context.imageSmoothingQuality = "high";
  if (region) {
    context.drawImage(source, region.x, region.y, region.width, region.height, 0, 0, width, height);
  } else {
    context.drawImage(source, 0, 0, width, height);
  }
  return canvas;
}

function getContext(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas is unavailable.");
  return context;
}
