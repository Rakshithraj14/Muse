import type { QrShape } from "./core/qr-shape";
import { download } from "./download";

/** Large enough to print a few centimetres wide. */
const MIN_PIXELS = 1200;

/** Saves the code as a PNG. Rejects if the browser cannot draw it. */
export async function saveQrImage({ size, path }: QrShape, slug: string): Promise<void> {
  // Whole pixels per module keep the edges sharp.
  const scale = Math.ceil(MIN_PIXELS / size);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size * scale;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("No canvas.");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.scale(scale, scale);
  context.fillStyle = "#000000";
  context.fill(new Path2D(path));
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("No image.");
  download(blob, `${slug}-qr.png`);
}
