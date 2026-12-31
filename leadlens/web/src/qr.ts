import { fitWithin } from "./core/image";
import { parseQrText, type QrContact } from "./core/qr-contact";

/** The browser's own reader; not in the TypeScript DOM types. */
interface Detector {
  detect: (source: CanvasImageSource) => Promise<Array<{ rawValue: string }>>;
}
interface DetectorClass {
  new (options: { formats: string[] }): Detector;
  getSupportedFormats: () => Promise<string[]>;
}

/** Long edges tried by the fallback reader. A small code in a big photo needs the second. */
const PHOTO_EDGES = [1000, 2000];
const VIDEO_EDGES = [800];

let native: Promise<Detector | null> | undefined;

/** Null where the browser has no reader, or has one without its QR support installed. */
async function nativeDetector(): Promise<Detector | null> {
  const { BarcodeDetector } = window as { BarcodeDetector?: DetectorClass };
  if (!BarcodeDetector) return null;
  try {
    const formats = await BarcodeDetector.getSupportedFormats();
    return formats.includes("qr_code") ? new BarcodeDetector({ formats: ["qr_code"] }) : null;
  } catch {
    return null;
  }
}

/**
 * Reads a QR code in a photo or the current video frame, on this device. Null if there is none.
 * Rejects only if the fallback reader cannot be downloaded.
 */
export async function readQr(source: HTMLCanvasElement | HTMLVideoElement): Promise<QrContact | null> {
  const detector = await (native ??= nativeDetector());
  let text: string | undefined;
  if (detector) {
    try {
      text = (await detector.detect(source)).find(({ rawValue }) => rawValue.trim())?.rawValue;
    } catch (error) {
      console.warn("The browser's QR reader failed, so the built-in one is used.", error);
      native = Promise.resolve(null);
      text = await decodeInPage(source);
    }
  } else {
    text = await decodeInPage(source);
  }
  return text?.trim() ? parseQrText(text) : null;
}

async function decodeInPage(source: HTMLCanvasElement | HTMLVideoElement): Promise<string | undefined> {
  const { decodeQR } = await import("qr/decode.js");
  const isVideo = source instanceof HTMLVideoElement;
  const full = isVideo
    ? { width: source.videoWidth, height: source.videoHeight }
    : { width: source.width, height: source.height };
  if (!full.width || !full.height) return undefined;

  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return undefined;
  let lastWidth = 0;
  for (const edge of isVideo ? VIDEO_EDGES : PHOTO_EDGES) {
    const { width, height } = fitWithin(full, edge);
    // The photo is not larger than the size already tried.
    if (width === lastWidth) break;
    lastWidth = width;
    canvas.width = width;
    canvas.height = height;
    context.drawImage(source, 0, 0, width, height);
    try {
      return decodeQR(context.getImageData(0, 0, width, height), {
        timeLimit: isVideo ? 40 : 400,
      });
    } catch {
      // It throws when there is no readable code.
    }
  }
  return undefined;
}
