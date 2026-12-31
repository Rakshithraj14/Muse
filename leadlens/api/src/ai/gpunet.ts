import { contactSchema } from "./answer";
import {
  SCORING_INSTRUCTIONS,
  scoringRequestText,
  VISION_INSTRUCTIONS,
  visionRequestText,
} from "./prompt";
import { ProviderError, type CardReader } from "./provider";

export const DEFAULT_GPUNET_BASE_URL = "https://ai.gpunet.dev/api/v1";
export const DEFAULT_GPUNET_VISION_MODEL = "z.ai/glm-5v-turbo";
export const DEFAULT_GPUNET_SCORING_MODEL = "z.ai/glm-5.3";
// Cloudflare in front of ai.gpunet.dev blocks non-browser User-Agents (403 error 1010).
export const GPUNET_USER_AGENT =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const TIMEOUT_MS = 25_000;

interface ChatMessageContentPart {
  type?: string;
  text?: string;
}

interface ChatCompletionAnswer {
  choices?: Array<{
    message?: {
      content?: string | ChatMessageContentPart[] | null;
    };
    finish_reason?: string | null;
  }>;
}

export interface GpunetOptions {
  apiKey: string;
  baseUrl?: string;
  visionModel?: string;
  scoringModel?: string;
  timeoutMs?: number;
}

export function gpunetReader({
  apiKey,
  baseUrl = DEFAULT_GPUNET_BASE_URL,
  visionModel = DEFAULT_GPUNET_VISION_MODEL,
  scoringModel = DEFAULT_GPUNET_SCORING_MODEL,
  timeoutMs = TIMEOUT_MS,
}: GpunetOptions): CardReader {
  const endpoint = `${baseUrl.replace(/\/+$/, "")}/chat/completions`;

  async function complete(
    model: string,
    messages: Array<Record<string, unknown>>,
    deadline: number,
    stage: "vision" | "scoring",
  ): Promise<unknown> {
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
      throw new ProviderError("timeout", "No answer from GPUNET.");
    }

    let answer: ChatCompletionAnswer | null;
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
          "User-Agent": GPUNET_USER_AGENT,
        },
        body: JSON.stringify({
          model,
          temperature: 0,
          response_format: { type: "json_object" },
          messages,
        }),
        // Covers both headers and a stalled response body.
        signal: AbortSignal.timeout(remainingMs),
      });
      if (!response.ok) {
        // Drain body so the connection can be released; never expose raw upstream text to users.
        const reason = (await response.text()).slice(0, 500);
        if (response.status === 401 || response.status === 403) {
          throw new ProviderError("auth", `GPUNET rejected credentials (${response.status}).`);
        }
        if (response.status === 413) {
          throw new ProviderError("too_large", `GPUNET answered 413: ${reason}`);
        }
        if (response.status === 429) {
          throw new ProviderError("rate_limited", `GPUNET answered 429: ${reason}`);
        }
        throw new ProviderError("unavailable", `GPUNET answered ${response.status}: ${reason}`);
      }
      answer = await response.json<ChatCompletionAnswer | null>();
    } catch (error) {
      if (error instanceof ProviderError) throw error;
      const isTimeout = error instanceof Error && ["TimeoutError", "AbortError"].includes(error.name);
      throw new ProviderError(isTimeout ? "timeout" : "unavailable", "No answer from GPUNET.", { cause: error });
    }
    return contentOf(answer, stage);
  }

  return async (image, profile) => {
    const deadline = Date.now() + timeoutMs;
    const visionAnswer = await complete(
      visionModel,
      [
        { role: "system", content: VISION_INSTRUCTIONS },
        {
          role: "user",
          content: [
            {
              type: "image_url",
              image_url: { url: `data:${image.mimeType};base64,${image.data}` },
            },
            { type: "text", text: visionRequestText() },
          ],
        },
      ],
      deadline,
      "vision",
    );

    const contact = extractContact(visionAnswer);
    if (!contact) return visionAnswer;
    if (!profile || !Object.values(contact).some((value) => value.trim().length > 0)) {
      return { contact, score: null };
    }

    const scoringAnswer = await complete(
      scoringModel,
      [
        { role: "system", content: SCORING_INSTRUCTIONS },
        { role: "user", content: scoringRequestText(contact, profile) },
      ],
      deadline,
      "scoring",
    );

    const score =
      scoringAnswer && typeof scoringAnswer === "object" && !Array.isArray(scoringAnswer) && "score" in scoringAnswer
        ? (scoringAnswer as { score: unknown }).score
        : undefined;
    return { contact, score };
  };
}

function extractContact(value: unknown): Record<string, string> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const parsed = contactSchema.safeParse((value as Record<string, unknown>).contact);
  return parsed.success ? parsed.data : null;
}

function contentOf(answer: ChatCompletionAnswer | null, stage: "vision" | "scoring"): unknown {
  const choice = answer?.choices?.[0];
  const reason = choice?.finish_reason ?? "";
  if (reason === "content_filter") {
    throw new ProviderError("refused", `GPUNET refused the ${stage} request: ${reason}`);
  }
  const content = choice?.message?.content;
  const text =
    typeof content === "string"
      ? content
      : Array.isArray(content)
        ? content.map((part) => (typeof part?.text === "string" ? part.text : "")).join("")
        : "";
  try {
    return JSON.parse(text);
  } catch {
    // Not logged: it can hold what is on the card.
    console.warn(`GPUNET ${stage} answer is not JSON. Finish reason: ${reason || "none"}.`);
    return undefined;
  }
}
