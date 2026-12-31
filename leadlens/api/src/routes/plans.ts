import { listPlans } from "../billing/entitlement";
import { json } from "../http";
import type { Route } from "../router";

export const planRoutes: Route[] = [
  { method: "GET", path: "/plans", handler: async ({ env }) => json({ plans: await listPlans(env.DB) }) },
];
