import { encodeThumbnail, fitWithin, type Size } from "./core/image";

/** Enough detail for OCR without exhausting memory on large phone photos. */
const MAX_PHOTO_EDGE = 2000;

export interface Photo {
  canvas: HTMLCanvasElement;
  previewUrl: string;
}

export function photoFromVideo(video: HTMLVideoElement): Photo {
  return createPhoto(video, { width: video.videoWidth, height: video.videoHeight });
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

export function createThumbnail({ canvas }: Photo): string | undefined {
  return encodeThumbnail(canvas, (size, quality) =>
    draw(canvas, size).toDataURL("image/jpeg", quality),
  );
}

function createPhoto(source: CanvasImageSource, size: Size): Photo {
  if (!size.width || !size.height) throw new Error("The image has no size.");
  const canvas = draw(source, fitWithin(size, MAX_PHOTO_EDGE));
  return { canvas, previewUrl: canvas.toDataURL("image/jpeg", 0.85) };
}

function draw(source: CanvasImageSource, { width, height }: Size): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas is unavailable.");
  // JPEG has no transparency; without this, clear areas of a PNG turn black.
  context.fillStyle = "#fff";
  context.fillRect(0, 0, width, height);
  context.drawImage(source, 0, 0, width, height);
  return canvas;
}
