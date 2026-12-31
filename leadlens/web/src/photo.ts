import { adaptiveCropRatio, centredCardRect, DEFAULT_CROP_SCALE, toPixels, type Rect } from "./core/crop";
import { toGray, toRgba, type GrayImage } from "./core/gray-image";
import { encodeThumbnail, fitWithin, type Size } from "./core/image";

/** Enough detail for OCR without exhausting memory on large phone photos. */
const MAX_PHOTO_EDGE = 2000;

export interface Photo {
  canvas: HTMLCanvasElement;
  previewUrl: string;
}

/** Takes the part of the current frame inside the guide. Defaults to the frame's orientation. */
export function photoFromVideo(video: HTMLVideoElement, ratio?: number): Photo {
  const frame = { width: video.videoWidth, height: video.videoHeight };
  const targetRatio = ratio ?? adaptiveCropRatio(frame);
  return createPhoto(video, frame, centredCardRect(frame, DEFAULT_CROP_SCALE, targetRatio));
}

export function cropPhoto({ canvas }: Photo, region: Rect): Photo {
  return createPhoto(canvas, canvas, region);
}

/** Throws if the browser cannot decode the file as an image. */
export async function photoFromFile(file: File): Promise<Photo> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return createPhoto(image, { width: image.naturalWidth, height: image.naturalHeight });
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function grayFromCanvas(canvas: HTMLCanvasElement): GrayImage {
  const { data } = getContext(canvas).getImageData(0, 0, canvas.width, canvas.height);
  return toGray(data, canvas);
}

export function canvasFromGray(image: GrayImage): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  getContext(canvas).putImageData(new ImageData(toRgba(image), image.width), 0, 0);
  return canvas;
}

export function createThumbnail({ canvas }: Photo): string | undefined {
  return encodeThumbnail(canvas, (size, quality) =>
    draw(canvas, size).toDataURL("image/jpeg", quality),
  );
}

function createPhoto(source: CanvasImageSource, size: Size, region?: Rect): Photo {
  if (!size.width || !size.height) throw new Error("The image has no size.");
  const part = toPixels(region ?? { x: 0, y: 0, width: size.width, height: size.height }, size);
  const canvas = draw(source, fitWithin(part, MAX_PHOTO_EDGE), part);
  return { canvas, previewUrl: canvas.toDataURL("image/jpeg", 0.85) };
}

/** Draws the source, or one region of it, at the given size. */
function draw(
  source: CanvasImageSource,
  { width, height }: Size,
  region?: Rect,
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
