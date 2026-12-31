import { describeProgress, PREPARING, type OcrProgress } from "./core/ocr-progress";
import { prepareForOcr } from "./photo";

/**
 * Reads the text in a photo on this device. The photo is never uploaded.
 *
 * Tesseract is only downloaded when this is first called. Its worker, engine and
 * English data come from the jsDelivr CDN, at versions pinned by the npm package.
 * Rejects if the download or the reading fails, or when the signal is aborted.
 */
export async function readText(
  canvas: HTMLCanvasElement,
  onProgress: (progress: OcrProgress) => void,
  signal: AbortSignal,
): Promise<string> {
  onProgress(PREPARING);
  const { createWorker } = await import("tesseract.js");
  signal.throwIfAborted();

  // createWorker never settles when the language data fails to load, and a call in
  // progress never settles after terminate(). This promise covers both cases.
  let stop!: (reason: unknown) => void;
  const stopped = new Promise<never>((_, reject) => (stop = reject));
  const onAbort = () => stop(signal.reason);
  signal.addEventListener("abort", onAbort);

  const starting = createWorker("eng", undefined, {
    logger: ({ status, progress }) => {
      if (!signal.aborted) onProgress(describeProgress(status, progress));
    },
    errorHandler: stop,
  });

  try {
    const worker = await Promise.race([starting, stopped]);
    const result = await Promise.race([worker.recognize(prepareForOcr(canvas)), stopped]);
    return result.data.text;
  } finally {
    signal.removeEventListener("abort", onAbort);
    // Also stops a worker that finishes starting after the user cancelled.
    starting.then(
      (worker) => worker.terminate(),
      () => {},
    );
  }
}
