import { contactSchema } from "./answer";
import {
  ALLOCATE_CRITERIA_INSTRUCTIONS,
  allocateCriteriaRequestText,
  COMPANY_PROFILE_INSTRUCTIONS,
  COMPANY_PROFILE_WEBSITE_INSTRUCTIONS,
  companyProfileRequestText,
  EVENT_POSTER_INSTRUCTIONS,
  eventPosterRequestText,
  EVENT_SUMMARY_INSTRUCTIONS,
  eventSummaryRequestText,
  SCORING_INSTRUCTIONS,
  scoringRequestText,
  VISION_INSTRUCTIONS,
  visionRequestText,
} from "./prompt";
import {
  ProviderError,
  type CardReader,
  type CompanyProfileFetcher,
  type CriteriaAllocator,
  type EventPosterReader,
  type EventSummaryWriter,
  type LeadScorer,
} from "./provider";

export const DEFAULT_GPUNET_BASE_URL = "https://ai.gpunet.dev/api/v1";
export const DEFAULT_GPUNET_VISION_MODEL = "z.ai/glm-5v-turbo";
export const DEFAULT_GPUNET_SCORING_MODEL = "z.ai/glm-5.3";
// Cloudflare in front of ai.gpunet.dev blocks non-browser User-Agents (403 error 1010).
export const GPUNET_USER_AGENT =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export const TIMEOUT_MS = 60_000;

/** Finish reasons, of OpenAI-compatible APIs and of z.ai's own, that mean the model will not answer. */
const REFUSALS = ["content_filter", "sensitive"];
/** Finish reasons that mean the provider failed halfway, with status 200 all the same. */
const OUTAGES = ["network_error", "error"];

type GpunetStage = "vision" | "scoring" | "company_profile" | "event_poster" | "event_summary";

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

function makeGpunetClient({
  apiKey,
  baseUrl = DEFAULT_GPUNET_BASE_URL,
  timeoutMs = TIMEOUT_MS,
}: Pick<GpunetOptions, "apiKey" | "baseUrl" | "timeoutMs">) {
  const endpoint = `${baseUrl.replace(/\/+$/, "")}/chat/completions`;

  async function complete(
    model: string,
    messages: Array<Record<string, unknown>>,
    deadline: number,
    stage: GpunetStage,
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

  return { complete, timeoutMs };
}

export function gpunetReader({
  apiKey,
  baseUrl = DEFAULT_GPUNET_BASE_URL,
  visionModel = DEFAULT_GPUNET_VISION_MODEL,
  scoringModel = DEFAULT_GPUNET_SCORING_MODEL,
  timeoutMs = TIMEOUT_MS,
}: GpunetOptions): CardReader {
  const { complete } = makeGpunetClient({ apiKey, baseUrl, timeoutMs });

  return async (image, profile, scoring) => {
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
        { role: "user", content: scoringRequestText(contact, profile, scoring) },
      ],
      deadline,
      "scoring",
    ).catch((error: unknown) => {
      // The card itself was read, which is worth keeping without a score.
      if (!(error instanceof ProviderError) || error.kind !== "refused") throw error;
      console.warn("GPUNET read a card but refused to score it.");
      return undefined;
    });

    const score =
      scoringAnswer && typeof scoringAnswer === "object" && !Array.isArray(scoringAnswer) && "score" in scoringAnswer
        ? (scoringAnswer as { score: unknown }).score
        : undefined;
    return { contact, score };
  };
}

export function gpunetLeadScorer({
  apiKey,
  baseUrl = DEFAULT_GPUNET_BASE_URL,
  scoringModel = DEFAULT_GPUNET_SCORING_MODEL,
  timeoutMs = TIMEOUT_MS,
}: Omit<GpunetOptions, "visionModel">): LeadScorer {
  const { complete } = makeGpunetClient({ apiKey, baseUrl, timeoutMs });

  return async (contact, profile, deadline = Date.now() + timeoutMs, scoring) => {
    return complete(
      scoringModel,
      [
        { role: "system", content: SCORING_INSTRUCTIONS },
        { role: "user", content: scoringRequestText({ ...contact }, profile, scoring) },
      ],
      deadline,
      "scoring",
    );
  };
}

export function gpunetCriteriaAllocator({
  apiKey,
  baseUrl = DEFAULT_GPUNET_BASE_URL,
  scoringModel = DEFAULT_GPUNET_SCORING_MODEL,
  timeoutMs = TIMEOUT_MS,
}: Omit<GpunetOptions, "visionModel">): CriteriaAllocator {
  const { complete } = makeGpunetClient({ apiKey, baseUrl, timeoutMs });

  return async (profile, criteria, deadline = Date.now() + timeoutMs) => {
    return complete(
      scoringModel,
      [
        { role: "system", content: ALLOCATE_CRITERIA_INSTRUCTIONS },
        { role: "user", content: allocateCriteriaRequestText(profile, criteria) },
      ],
      deadline,
      "scoring",
    );
  };
}

export function gpunetCompanyProfiler({
  apiKey,
  baseUrl = DEFAULT_GPUNET_BASE_URL,
  scoringModel = DEFAULT_GPUNET_SCORING_MODEL,
  timeoutMs = TIMEOUT_MS,
}: Omit<GpunetOptions, "visionModel">): CompanyProfileFetcher {
  const { complete } = makeGpunetClient({ apiKey, baseUrl, timeoutMs });

  return async (company, context) => {
    const hasWebsiteText = Boolean(context?.websiteText);
    return complete(
      scoringModel,
      [
        {
          role: "system",
          content: hasWebsiteText ? COMPANY_PROFILE_WEBSITE_INSTRUCTIONS : COMPANY_PROFILE_INSTRUCTIONS,
        },
        { role: "user", content: companyProfileRequestText(company, context) },
      ],
      Date.now() + timeoutMs,
      "company_profile",
    );
  };
}

export function gpunetEventPosterReader({
  apiKey,
  baseUrl = DEFAULT_GPUNET_BASE_URL,
  visionModel = DEFAULT_GPUNET_VISION_MODEL,
  timeoutMs = TIMEOUT_MS,
}: Omit<GpunetOptions, "scoringModel">): EventPosterReader {
  const { complete } = makeGpunetClient({ apiKey, baseUrl, timeoutMs });

  return async (image) => {
    return complete(
      visionModel,
      [
        { role: "system", content: EVENT_POSTER_INSTRUCTIONS },
        {
          role: "user",
          content: [
            {
              type: "image_url",
              image_url: { url: `data:${image.mimeType};base64,${image.data}` },
            },
            { type: "text", text: eventPosterRequestText() },
          ],
        },
      ],
      Date.now() + timeoutMs,
      "event_poster",
    );
  };
}

export function gpunetEventSummaryWriter({
  apiKey,
  baseUrl = DEFAULT_GPUNET_BASE_URL,
  scoringModel = DEFAULT_GPUNET_SCORING_MODEL,
  timeoutMs = TIMEOUT_MS,
}: Omit<GpunetOptions, "visionModel">): EventSummaryWriter {
  const { complete } = makeGpunetClient({ apiKey, baseUrl, timeoutMs });

  return async (payload, deadline = Date.now() + timeoutMs) => {
    return complete(
      scoringModel,
      [
        { role: "system", content: EVENT_SUMMARY_INSTRUCTIONS },
        { role: "user", content: eventSummaryRequestText(payload) },
      ],
      deadline,
      "event_summary",
    );
  };
}

function extractContact(value: unknown): Record<string, string> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const parsed = contactSchema.safeParse((value as Record<string, unknown>).contact);
  return parsed.success ? parsed.data : null;
}

function stripCodeFences(text: string): string {
  const trimmed = text.trim();
  const match = trimmed.match(/^```(?:[a-zA-Z0-9_-]+)?\s*([\s\S]*?)\s*```$/);
  return match ? match[1]!.trim() : trimmed;
}

function contentOf(answer: ChatCompletionAnswer | null, stage: GpunetStage): unknown {
  const choice = answer?.choices?.[0];
  // Gateways also report their own errors with status 200. The model said nothing, good or bad.
  if (!choice) throw new ProviderError("unavailable", `GPUNET sent no ${stage} answer.`);
  const reason = choice.finish_reason ?? "";
  if (OUTAGES.includes(reason)) {
    throw new ProviderError("unavailable", `GPUNET broke off the ${stage} answer: ${reason}`);
  }
  if (REFUSALS.includes(reason)) {
    throw new ProviderError("refused", `GPUNET refused the ${stage} request: ${reason}`);
  }
  const content = choice.message?.content;
  const text =
    typeof content === "string"
      ? content
      : Array.isArray(content)
        ? content.map((part) => (typeof part?.text === "string" ? part.text : "")).join("")
        : "";
  try {
    return JSON.parse(stripCodeFences(text));
  } catch {
    // Not logged: it can hold what is on the card or user-entered company details.
    console.warn(`GPUNET ${stage} answer is not JSON. Finish reason: ${reason || "none"}.`);
    return undefined;
  }
}
