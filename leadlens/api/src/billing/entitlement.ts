import type { Plan, PlanInfo } from "@leadlens/shared";

/**
 * SQL for the plan a user has at a moment. ?1 is the user; `now` names the parameter with
 * the time. Everything that depends on the plan uses this, so it is never out of date.
 */
export function planAt(now: string): string {
  return `(SELECT CASE
      WHEN s.period_end > ${now} THEN s.plan
      WHEN s.next_period_end > ${now} THEN s.next_plan
      ELSE u.plan END
    FROM users u LEFT JOIN subscriptions s ON s.user_id = u.id WHERE u.id = ?1)`;
}

interface PlanRow {
  id: Plan;
  name: string;
  scans_per_month: number;
  price_paise: number | null;
}

export async function listPlans(db: D1Database): Promise<PlanInfo[]> {
  const { results } = await db.prepare("SELECT * FROM plans ORDER BY scans_per_month").all<PlanRow>();
  return results.map((row) => ({
    id: row.id,
    name: row.name,
    scansPerMonth: row.scans_per_month,
    pricePaise: row.price_paise,
  }));
}
