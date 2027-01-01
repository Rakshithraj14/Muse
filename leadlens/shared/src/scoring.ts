import type { ScoringBreakdownItem, ScoringCriteriaConfig, ScoringCriterion } from "./index";

export const DEFAULT_SCORING_CRITERIA: ReadonlyArray<ScoringCriterion> = [
  {
    id: "role_seniority",
    name: "Role & seniority",
    guidance: "Decision makers, founders, VPs, or budget owners score highest; individual contributors score lower.",
    points: 25,
  },
  {
    id: "company_fit",
    name: "Company fit",
    guidance: "Industry, company size, and business model match our ideal customer profile.",
    points: 25,
  },
  {
    id: "need_intent",
    name: "Need / intent",
    guidance: "Clear pain point, active project, or buying signal visible from role, company, or notes.",
    points: 20,
  },
  {
    id: "geography",
    name: "Geography",
    guidance: "Located in or serving our target regions, cities, or shipping markets.",
    points: 10,
  },
  {
    id: "contactability",
    name: "Contactability",
    guidance: "Direct work email, mobile phone, website, or clear reachability for follow-up.",
    points: 10,
  },
  {
    id: "event_relevance",
    name: "Event relevance",
    guidance: "Context of the event or meeting aligns with our offering and current sales timing.",
    points: 10,
  },
];

export function cloneDefaultCriteria(): ScoringCriterion[] {
  return DEFAULT_SCORING_CRITERIA.map((item) => ({ ...item }));
}

export function defaultScoringConfig(): ScoringCriteriaConfig {
  return {
    criteria: cloneDefaultCriteria(),
    mode: "default",
  };
}

export function totalCriteriaPoints(criteria: ReadonlyArray<Pick<ScoringCriterion, "points">>): number {
  return criteria.reduce((sum, item) => sum + (Number.isFinite(item.points) ? Math.round(item.points) : 0), 0);
}

/**
 * Scales non-negative weights so their integer values sum to exactly 100 using the largest-remainder
 * method. If every weight is zero, distributes evenly across all items.
 */
export function normalizePointsTo100<T extends { points: number }>(items: ReadonlyArray<T>): T[] {
  if (items.length === 0) return [];
  const clean = items.map((item) => Math.max(0, Number.isFinite(item.points) ? item.points : 0));
  const sum = clean.reduce((acc, value) => acc + value, 0);

  if (sum <= 0) {
    const base = Math.floor(100 / items.length);
    let remainder = 100 - base * items.length;
    return items.map((item) => {
      const bonus = remainder > 0 ? 1 : 0;
      if (remainder > 0) remainder--;
      return { ...item, points: base + bonus };
    });
  }

  const exact = clean.map((value) => (value / sum) * 100);
  const floored = exact.map((value) => Math.floor(value));
  let remainder = 100 - floored.reduce((acc, value) => acc + value, 0);

  const ranked = exact
    .map((value, index) => ({ index, frac: value - floored[index]! }))
    .sort((a, b) => b.frac - a.frac || a.index - b.index);

  for (let i = 0; i < remainder; i++) {
    floored[ranked[i % ranked.length]!.index]! += 1;
  }

  return items.map((item, index) => ({ ...item, points: floored[index]! }));
}

export function slugifyCriterionId(name: string, index: number): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
  return slug || `criterion_${index + 1}`;
}

export function safeParseBreakdown(raw: string | null | undefined): ScoringBreakdownItem[] | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) return null;
    const valid = parsed.filter(
      (item): item is ScoringBreakdownItem =>
        Boolean(item) &&
        typeof item === "object" &&
        typeof item.name === "string" &&
        typeof item.score === "number" &&
        typeof item.maxPoints === "number" &&
        typeof item.note === "string",
    );
    return valid.length > 0 ? valid : null;
  } catch {
    return null;
  }
}
