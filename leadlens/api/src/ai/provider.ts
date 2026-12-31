import type { CompanyProfile } from "@leadlens/shared";
import type { Env } from "../router";
import { geminiReader } from "./gemini";

export interface CardImage {
  mimeType: string;
  /** Base64. */
  data: string;
}

/**
 * Asks an AI model to read and score a card. Returns the model's answer as it is, which may
 * be anything: `scan.ts` checks it. Throws a ProviderError if there is no answer.
 */
export type CardReader = (image: CardImage, profile: CompanyProfile | null) => Promise<unknown>;

export class ProviderError extends Error {
  constructor(
    /** "refused": the model will not read this image, so trying again does not help. */
    readonly kind: "unavailable" | "timeout" | "refused",
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

/** The configured AI, or null. The only place that knows which providers exist. */
export function cardReader(env: Env): CardReader | null {
  const { GEMINI_API_KEY: apiKey, GEMINI_MODEL: model } = env;
  return apiKey && model ? geminiReader({ apiKey, model }) : null;
}
