import type { WorkerParams } from "tesseract.js";
import type { GrayImage } from "./core/gray-image";
import { linesFromBlocks } from "./core/ocr-lines";
import { describeProgress, PREPARING, type OcrProgress } from "./core/ocr-progress";
import { readCard, TESSERACT_PARAMETERS, type CardReading, type Pass } from "./core/read-card";
import { canvasFromGray, type Photo } from "./photo";

/**
 * Reads the contact details in a photo on this device. The photo is never uploaded.
 *
 * Tesseract is only downloaded when this is first called. Its worker, engine and
 * English data come from the jsDelivr CDN, at versions pinned by the npm package.
 * Rejects if the download or the reading fails, or when the signal is aborted.
 */
export async function readPhoto(
  { gray, card }: Photo,
  onProgress: (progress: OcrProgress) => void,
  signal: AbortSignal,
): Promise<CardReading> {
  onProgress(PREPARING);
  const { createWorker } = await import("tesseract.js");
  signal.throwIfAborted();

  // createWorker never settles when the language data fails to load, and a call in
  // progress never settles after terminate(). This promise covers both cases.
  let stop!: (reason: unknown) => void;
  const stopped = new Promise<never>((_, reject) => (stop = reject));
  const onAbort = () => stop(signal.reason);
  signal.addEventListener("abort", onAbort);

  let pass: Pass = "orient";
  const starting = createWorker("eng", undefined, {
    logger: ({ status, progress }) => {
      if (!signal.aborted) onProgress(describeProgress(status, progress, pass));
    },
    errorHandler: stop,
  });

  try {
    const worker = await Promise.race([starting, stopped]);
    await Promise.race([worker.setParameters(TESSERACT_PARAMETERS as Partial<WorkerParams>), stopped]);
    const recognize = async (image: GrayImage, nextPass: Pass) => {
      signal.throwIfAborted();
      pass = nextPass;
      const reading = worker.recognize(canvasFromGray(image), {}, { blocks: true });
      const { data } = await Promise.race([reading, stopped]);
      return linesFromBlocks(data.blocks);
    };
    return await readCard(gray, recognize, card);
  } finally {
    signal.removeEventListener("abort", onAbort);
    // Also stops a worker that finishes starting after the user cancelled.
    starting.then(
      (worker) => worker.terminate(),
      () => {},
    );
  }
}
