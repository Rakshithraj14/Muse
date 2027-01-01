import type { CompanyProfile, ContactFields, ScoringCriteriaConfig, ScoringCriterion } from "@leadlens/shared";
import type { Env } from "../router";
import { geminiEventPosterReader, geminiReader } from "./gemini";
import {
  DEFAULT_GPUNET_BASE_URL,
  DEFAULT_GPUNET_SCORING_MODEL,
  DEFAULT_GPUNET_VISION_MODEL,
  gpunetCompanyProfiler,
  gpunetCriteriaAllocator,
  gpunetEventPosterReader,
  gpunetEventSummaryWriter,
  gpunetLeadScorer,
  gpunetReader,
} from "./gpunet";

export interface CardImage {
  mimeType: string;
  /** Base64. */
  data: string;
}

/**
 * Asks an AI model to read and score a card. Returns the model's answer as it is, which may
 * be anything: `scan.ts` checks it. Throws a ProviderError if there is no answer.
 */
export type CardReader = (
  image: CardImage,
  profile: CompanyProfile | null,
  scoring?: ScoringCriteriaConfig | null,
) => Promise<unknown>;

/**
 * Asks the GPUNET scoring model to score an existing lead against the seller's profile.
 * Returns the model's raw JSON answer, which `score-lead.ts` validates with Zod.
 * `deadline` (epoch ms) lets a repeated request share the time of the first one.
 */
export type LeadScorer = (
  contact: ContactFields,
  profile: CompanyProfile,
  deadline?: number,
  scoring?: ScoringCriteriaConfig | null,
) => Promise<unknown>;

/**
 * Asks the GPUNET scoring model to allocate 100 points across the user's scoring criteria.
 */
export type CriteriaAllocator = (
  profile: CompanyProfile,
  criteria: ReadonlyArray<ScoringCriterion>,
  deadline?: number,
) => Promise<unknown>;

export interface CompanyProfileContext {
  websiteUrl?: string;
  websiteText?: string;
}

/**
 * Asks the GPUNET scoring model to draft a company profile from a company name
 * and optional grounded homepage text.
 * Returns the model's raw JSON answer, which `company-profile-ai.ts` validates with Zod.
 */
export type CompanyProfileFetcher = (
  company: string,
  context?: CompanyProfileContext,
) => Promise<unknown>;

/**
 * Asks a vision model to read an event poster photo into name/date/location.
 * Returns the raw JSON answer, which `event-ai.ts` validates strictly.
 */
export type EventPosterReader = (image: CardImage) => Promise<unknown>;

/**
 * Asks a scoring/text model to write a post-event summary from captured leads.
 * Returns the raw JSON answer, which `event-ai.ts` validates strictly.
 */
export type EventSummaryWriter = (
  payload: Parameters<typeof import("./prompt").eventSummaryRequestText>[0],
  deadline?: number,
) => Promise<unknown>;

export type ProviderErrorKind =
  | "unavailable"
  | "timeout"
  | "refused"
  | "auth"
  | "rate_limited"
  | "too_large";

export class ProviderError extends Error {
  constructor(
    /**
     * "refused": the model will not read this image, so trying again does not help.
     * "too_large": the provider rejected the image size.
     * "auth": credentials were rejected by the provider.
     * "rate_limited": the provider throttled the request (HTTP 429).
     */
    readonly kind: ProviderErrorKind,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

/** The configured AI, or null. The only place that knows which providers exist. */
export function cardReader(env: Env): CardReader | null {
  const choice = env.AI_PROVIDER?.trim().toLowerCase();
  const gpunetKey = env.GPUNET_API_KEY?.trim();
  const geminiKey = env.GEMINI_API_KEY?.trim();
  const geminiModel = env.GEMINI_MODEL?.trim();

  const makeGpunet = () =>
    gpunetKey
      ? gpunetReader({
          apiKey: gpunetKey,
          baseUrl: env.GPUNET_BASE_URL?.trim() || DEFAULT_GPUNET_BASE_URL,
          visionModel: env.GPUNET_VISION_MODEL?.trim() || DEFAULT_GPUNET_VISION_MODEL,
          scoringModel: env.GPUNET_SCORING_MODEL?.trim() || DEFAULT_GPUNET_SCORING_MODEL,
        })
      : null;

  const makeGemini = () => (geminiKey && geminiModel ? geminiReader({ apiKey: geminiKey, model: geminiModel }) : null);

  if (choice === "gpunet") return makeGpunet();
  if (choice === "gemini") return makeGemini();
  if (choice) {
    console.error(`AI scans are off: unknown AI_PROVIDER "${choice}".`);
    return null;
  }

  return makeGpunet() ?? makeGemini();
}

/** GPUNET scoring model scorer for existing leads, or null if not configured. */
export function leadScorer(env: Env): LeadScorer | null {
  const choice = env.AI_PROVIDER?.trim().toLowerCase();
  if (choice && choice !== "gpunet") {
    console.error(`AI lead scoring is off: AI_PROVIDER "${choice}" is not "gpunet".`);
    return null;
  }
  const gpunetKey = env.GPUNET_API_KEY?.trim();
  if (!gpunetKey) return null;
  return gpunetLeadScorer({
    apiKey: gpunetKey,
    baseUrl: env.GPUNET_BASE_URL?.trim() || DEFAULT_GPUNET_BASE_URL,
    scoringModel: env.GPUNET_SCORING_MODEL?.trim() || DEFAULT_GPUNET_SCORING_MODEL,
  });
}

/** GPUNET scoring model fetcher for company profile drafts, or null if not configured. */
export function companyProfileFetcher(env: Env): CompanyProfileFetcher | null {
  const choice = env.AI_PROVIDER?.trim().toLowerCase();
  if (choice && choice !== "gpunet") {
    console.error(`AI company profile lookup is off: AI_PROVIDER "${choice}" is not "gpunet".`);
    return null;
  }
  const gpunetKey = env.GPUNET_API_KEY?.trim();
  if (!gpunetKey) return null;
  return gpunetCompanyProfiler({
    apiKey: gpunetKey,
    baseUrl: env.GPUNET_BASE_URL?.trim() || DEFAULT_GPUNET_BASE_URL,
    scoringModel: env.GPUNET_SCORING_MODEL?.trim() || DEFAULT_GPUNET_SCORING_MODEL,
  });
}

/** GPUNET scoring model allocator for 100-point scoring criteria, or null if not configured. */
export function criteriaAllocator(env: Env): CriteriaAllocator | null {
  const choice = env.AI_PROVIDER?.trim().toLowerCase();
  if (choice && choice !== "gpunet") {
    console.error(`AI criteria allocation is off: AI_PROVIDER "${choice}" is not "gpunet".`);
    return null;
  }
  const gpunetKey = env.GPUNET_API_KEY?.trim();
  if (!gpunetKey) return null;
  return gpunetCriteriaAllocator({
    apiKey: gpunetKey,
    baseUrl: env.GPUNET_BASE_URL?.trim() || DEFAULT_GPUNET_BASE_URL,
    scoringModel: env.GPUNET_SCORING_MODEL?.trim() || DEFAULT_GPUNET_SCORING_MODEL,
  });
}

/** Vision reader for event posters (GPUNET default, Gemini fallback or when selected). */
export function eventPosterReader(env: Env): EventPosterReader | null {
  const choice = env.AI_PROVIDER?.trim().toLowerCase();
  const gpunetKey = env.GPUNET_API_KEY?.trim();
  const geminiKey = env.GEMINI_API_KEY?.trim();
  const geminiModel = env.GEMINI_MODEL?.trim();

  const makeGpunet = () =>
    gpunetKey
      ? gpunetEventPosterReader({
          apiKey: gpunetKey,
          baseUrl: env.GPUNET_BASE_URL?.trim() || DEFAULT_GPUNET_BASE_URL,
          visionModel: env.GPUNET_VISION_MODEL?.trim() || DEFAULT_GPUNET_VISION_MODEL,
        })
      : null;

  const makeGemini = () =>
    geminiKey && geminiModel ? geminiEventPosterReader({ apiKey: geminiKey, model: geminiModel }) : null;

  if (choice === "gpunet") return makeGpunet();
  if (choice === "gemini") return makeGemini();
  if (choice) {
    console.error(`AI event poster extraction is off: unknown AI_PROVIDER "${choice}".`);
    return null;
  }

  return makeGpunet() ?? makeGemini();
}

/** GPUNET text model writer for post-event summaries, or null if not configured. */
export function eventSummaryWriter(env: Env): EventSummaryWriter | null {
  const choice = env.AI_PROVIDER?.trim().toLowerCase();
  if (choice && choice !== "gpunet") {
    console.error(`AI event summary is off: AI_PROVIDER "${choice}" is not "gpunet".`);
    return null;
  }
  const gpunetKey = env.GPUNET_API_KEY?.trim();
  if (!gpunetKey) return null;
  return gpunetEventSummaryWriter({
    apiKey: gpunetKey,
    baseUrl: env.GPUNET_BASE_URL?.trim() || DEFAULT_GPUNET_BASE_URL,
    scoringModel: env.GPUNET_SCORING_MODEL?.trim() || DEFAULT_GPUNET_SCORING_MODEL,
  });
}
