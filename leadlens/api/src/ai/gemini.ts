import {
  EVENT_POSTER_INSTRUCTIONS,
  eventPosterRequestText,
  INSTRUCTIONS,
  requestText,
} from "./prompt";
import { ProviderError, type CardReader, type EventPosterReader } from "./provider";

const BASE_URL = "https://generativelanguage.googleapis.com/v1beta";
const TIMEOUT_MS = 25_000;

const TEXT = { type: "STRING" };
const RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    contact: {
      type: "OBJECT",
      properties: { name: TEXT, phone: TEXT, email: TEXT, company: TEXT, website: TEXT },
      required: ["name", "phone", "email", "company", "website"],
    },
    score: {
      type: "OBJECT",
      nullable: true,
      properties: { points: { type: "INTEGER" }, why: TEXT, pitch: TEXT },
      required: ["points", "why", "pitch"],
    },
  },
  required: ["contact", "score"],
};

const EVENT_POSTER_SCHEMA = {
  type: "OBJECT",
  properties: {
    event: {
      type: "OBJECT",
      properties: { name: TEXT, date: TEXT, location: TEXT },
      required: ["name", "date", "location"],
    },
  },
  required: ["event"],
};

/** Finish reasons that mean the model will not answer for this image. */
const REFUSALS = ["SAFETY", "RECITATION", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII", "IMAGE_SAFETY"];

interface GeminiAnswer {
  candidates?: Array<{
    content?: { parts?: Array<{ text?: string; thought?: boolean }> };
    finishReason?: string;
  }>;
  promptFeedback?: { blockReason?: string };
}

interface Options {
  apiKey: string;
  model: string;
  baseUrl?: string;
  timeoutMs?: number;
}

export function geminiReader({ apiKey, model, baseUrl = BASE_URL, timeoutMs = TIMEOUT_MS }: Options): CardReader {
  return async (image, profile) => {
    let answer: GeminiAnswer | null;
    try {
      const response = await fetch(`${baseUrl}/models/${encodeURIComponent(model)}:generateContent`, {
        method: "POST",
        // Not in the address, which ends up in logs.
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: INSTRUCTIONS }] },
          contents: [
            {
              role: "user",
              parts: [
                { inlineData: { mimeType: image.mimeType, data: image.data } },
                { text: requestText(profile) },
              ],
            },
          ],
          generationConfig: {
            temperature: 0,
            responseMimeType: "application/json",
            responseSchema: RESPONSE_SCHEMA,
          },
        }),
        // Also covers the body, which can stall too.
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) {
        const reason = (await response.text()).slice(0, 500);
        throw new ProviderError("unavailable", `Gemini answered ${response.status}: ${reason}`);
      }
      answer = await response.json<GeminiAnswer | null>();
    } catch (error) {
      if (error instanceof ProviderError) throw error;
      const isTimeout = error instanceof Error && ["TimeoutError", "AbortError"].includes(error.name);
      throw new ProviderError(isTimeout ? "timeout" : "unavailable", "No answer from Gemini.", { cause: error });
    }
    return contentOf(answer);
  };
}

export function geminiEventPosterReader({
  apiKey,
  model,
  baseUrl = BASE_URL,
  timeoutMs = TIMEOUT_MS,
}: Options): EventPosterReader {
  return async (image) => {
    let answer: GeminiAnswer | null;
    try {
      const response = await fetch(`${baseUrl}/models/${encodeURIComponent(model)}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: EVENT_POSTER_INSTRUCTIONS }] },
          contents: [
            {
              role: "user",
              parts: [
                { inlineData: { mimeType: image.mimeType, data: image.data } },
                { text: eventPosterRequestText() },
              ],
            },
          ],
          generationConfig: {
            temperature: 0,
            responseMimeType: "application/json",
            responseSchema: EVENT_POSTER_SCHEMA,
          },
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) {
        const reason = (await response.text()).slice(0, 500);
        if (response.status === 401 || response.status === 403) {
          throw new ProviderError("auth", `Gemini rejected credentials (${response.status}).`);
        }
        if (response.status === 413) {
          throw new ProviderError("too_large", `Gemini answered 413: ${reason}`);
        }
        if (response.status === 429) {
          throw new ProviderError("rate_limited", `Gemini answered 429: ${reason}`);
        }
        throw new ProviderError("unavailable", `Gemini answered ${response.status}: ${reason}`);
      }
      answer = await response.json<GeminiAnswer | null>();
    } catch (error) {
      if (error instanceof ProviderError) throw error;
      const isTimeout = error instanceof Error && ["TimeoutError", "AbortError"].includes(error.name);
      throw new ProviderError(isTimeout ? "timeout" : "unavailable", "No answer from Gemini.", { cause: error });
    }
    return contentOf(answer);
  };
}

function contentOf(answer: GeminiAnswer | null): unknown {
  const candidate = answer?.candidates?.[0];
  const reason = answer?.promptFeedback?.blockReason ?? candidate?.finishReason ?? "";
  if (answer?.promptFeedback?.blockReason || REFUSALS.includes(reason)) {
    throw new ProviderError("refused", `Gemini refused the image: ${reason}`);
  }
  // The model said nothing, good or bad.
  if (!candidate) throw new ProviderError("unavailable", "Gemini sent no answer.");
  const text = (candidate.content?.parts ?? [])
    .filter((part) => !part.thought)
    .map((part) => part.text ?? "")
    .join("");
  try {
    return JSON.parse(text);
  } catch {
    // Not logged: it can hold what is on the card.
    console.warn(`Gemini's answer is not JSON. Finish reason: ${reason || "none"}.`);
    return undefined;
  }
}
