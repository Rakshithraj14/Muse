import { scoringCriteriaConfigSchema, scoringCriterionSchema, z } from "@leadlens/shared/schemas";
import { signedIn } from "../auth/session";
import {
  allocateScoringCriteria,
  deleteScoringCriteria,
  findScoringCriteria,
  saveScoringCriteria,
} from "../ai/scoring-criteria";
import { json, readBody } from "../http";
import type { Route } from "../router";

const allocateBodySchema = z
  .strictObject({
    criteria: z.array(scoringCriterionSchema).min(1).max(12).optional(),
  })
  .optional();

export const scoringRoutes: Route[] = [
  {
    method: "GET",
    path: "/scoring-criteria",
    handler: signedIn(async ({ env }, user) => json({ config: await findScoringCriteria(env.DB, user.id) })),
  },
  {
    method: "PUT",
    path: "/scoring-criteria",
    handler: signedIn(async ({ request, env }, user) => {
      const config = await readBody(request, scoringCriteriaConfigSchema);
      return json({ config: await saveScoringCriteria(env.DB, user.id, config) });
    }),
  },
  {
    method: "DELETE",
    path: "/scoring-criteria",
    handler: signedIn(async ({ env }, user) => json({ config: await deleteScoringCriteria(env.DB, user.id) })),
  },
  {
    method: "POST",
    path: "/ai/allocate-criteria",
    handler: signedIn(async ({ request, env }, user) => {
      const rawText = await request.text();
      const body = rawText.trim()
        ? await readBody(
            new Request(request.url, { method: "POST", headers: request.headers, body: rawText }),
            allocateBodySchema,
          )
        : undefined;
      return json({ config: await allocateScoringCriteria(env, user.id, body?.criteria) });
    }),
  },
];
