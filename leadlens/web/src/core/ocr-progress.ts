import type { Pass } from "./read-card";

export interface OcrProgress {
  label: string;
  /** From 0 to 1, or null while the remaining work is unknown. */
  value: number | null;
}

export const PREPARING: OcrProgress = { label: "Getting the text reader ready", value: null };

/** Up to four quick readings of unknown number, so no percentage. */
export const ORIENTING: OcrProgress = { label: "Finding which way up it is", value: null };

/** Turns a Tesseract log message into something to show the user. */
export function describeProgress(status: string, progress: number, pass: Pass): OcrProgress {
  // Every earlier status is setup, which reports no useful percentage.
  if (status !== "recognizing text") return PREPARING;
  if (pass === "orient") return ORIENTING;
  return { label: "Reading the card", value: Math.min(1, Math.max(0, progress)) };
}
