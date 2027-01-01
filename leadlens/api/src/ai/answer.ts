import type { ContactFields, LeadScore, ScoringBreakdownItem } from "@leadlens/shared";
import { z } from "@leadlens/shared/schemas";

const text = (max: number) => z.string().trim().max(max);

/** What the model has to answer. Limits are those of a lead, so a result can always be saved. */
export const contactSchema = z.object({
  name: text(500),
  phone: text(500),
  email: text(500),
  company: text(500),
  website: text(2000),
});

const answerSchema = z.object({
  contact: contactSchema,
  score: z
    .object({
      points: z.number().min(0).max(100),
      why: text(1000).min(1),
      pitch: text(1000).min(1),
      breakdown: z.unknown().optional(),
    })
    .nullish(),
});

/** Cuts instead of refusing: a long answer is still a good one. Never leaves half an emoji behind. */
const cutText = z
  .string()
  .trim()
  .min(1)
  .transform((value) => value.slice(0, 1000).replace(/[\uD800-\uDBFF]$/, "").trimEnd());

/** Models also write 82 as "82", "82.5", "82%" or "82/100". */
const looseNumber = (value: unknown) => {
  const match = typeof value === "string" ? value.trim().match(/^(-?\d+(?:\.\d+)?)\s*(?:%|\/\s*100)?$/) : null;
  return match ? Number(match[1]) : value;
};

/** A rating is not read, so any word for it ("High", "medium") is fine: it is set from the points. */
const looseScoreSchema = z.object({
  points: z.preprocess(looseNumber, z.number().min(0).max(100)),
  why: cutText,
  pitch: cutText,
  breakdown: z.unknown().optional(),
});

const looseBreakdownItemSchema = z.object({
  id: z.string().trim().max(60).optional(),
  name: z.string().trim().min(1).max(80),
  score: z.preprocess(looseNumber, z.number().min(0).max(100)),
  maxPoints: z.preprocess(looseNumber, z.number().min(0).max(100)),
  note: z.string().trim().max(300).default(""),
});

function checkBreakdown(raw: unknown): ScoringBreakdownItem[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const items: ScoringBreakdownItem[] = [];
  for (const entry of raw.slice(0, 12)) {
    const parsed = looseBreakdownItemSchema.safeParse(entry);
    if (!parsed.success) continue;
    const maxPoints = Math.round(parsed.data.maxPoints);
    const score = Math.min(maxPoints, Math.max(0, Math.round(parsed.data.score)));
    const item: ScoringBreakdownItem = {
      name: parsed.data.name,
      score,
      maxPoints,
      note: parsed.data.note,
    };
    if (parsed.data.id) item.id = parsed.data.id;
    items.push(item);
  }
  return items.length > 0 ? items : undefined;
}

export interface CardReading {
  contact: ContactFields;
  /** Fields that were read but make no sense, so they were left empty. */
  unclear: Array<keyof ContactFields>;
  score: LeadScore | null;
}

/** Null if the answer cannot be used. */
export function checkAnswer(answer: unknown, wantsScore: boolean): CardReading | null {
  const result = answerSchema.safeParse(answer);
  if (!result.success) {
    // Paths only, not values: those are somebody's contact details.
    console.warn("AI answer refused:", result.error.issues.map(({ path, code }) => `${path.join(".")} ${code}`).join(", "));
    return null;
  }
  const { contact, score } = result.data;

  const unclear = (Object.keys(PLAUSIBLE) as Array<keyof typeof PLAUSIBLE>).filter(
    (field) => contact[field] && !PLAUSIBLE[field](contact[field]),
  );
  for (const field of unclear) contact[field] = "";

  if (!wantsScore || !Object.values(contact).some(Boolean)) return { contact, unclear, score: null };
  if (!score) {
    console.warn("AI answer refused: the score is missing.");
    return null;
  }
  const points = Math.round(score.points);
  const breakdown = checkBreakdown(score.breakdown);
  const leadScore: LeadScore = { rating: ratingOf(points), points, why: score.why, pitch: score.pitch };
  if (breakdown) leadScore.breakdown = breakdown;
  return { contact, unclear, score: leadScore };
}

/** Reads `{ score: { points, why, pitch, breakdown? } }`, or the same without the wrapper. Null if unusable. */
export function checkLeadScore(answer: unknown): LeadScore | null {
  const wrapped = (answer as { score?: unknown } | null | undefined)?.score;
  const result = looseScoreSchema.safeParse(wrapped && typeof wrapped === "object" ? wrapped : answer);
  if (!result.success) {
    // Paths only, not values: those can hold somebody's details.
    console.warn(
      "AI score answer refused:",
      result.error.issues.map(({ path, code }) => `${path.join(".") || "answer"} ${code}`).join(", "),
    );
    return null;
  }
  const { why, pitch } = result.data;
  const points = Math.round(result.data.points);
  const breakdown = checkBreakdown(result.data.breakdown);
  const score: LeadScore = { rating: ratingOf(points), points, why, pitch };
  if (breakdown) score.breakdown = breakdown;
  return score;
}

const PLAUSIBLE = {
  email: (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value),
  phone: (value: string) => (value.match(/\d/g)?.length ?? 0) >= 5,
  website: (value: string) => /^(https?:\/\/)?[^\s/:@?#\\]+\.[^\s/:@?#\\]+(:\d+)?([/?#]\S*)?$/i.test(value),
};

/** Set here rather than by the model, so the word always fits the number. */
function ratingOf(points: number): LeadScore["rating"] {
  if (points >= 70) return "hot";
  return points >= 40 ? "warm" : "cold";
}
