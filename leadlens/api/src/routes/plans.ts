import { ocrScanSchema } from "@leadlens/shared/schemas";
import { signedIn } from "../auth/session";
import { countOcrScan, findEntitlements, listPlans } from "../billing/entitlement";
import { json, readBody } from "../http";
import type { Route } from "../router";

export const planRoutes: Route[] = [
  { method: "GET", path: "/plans", handler: async ({ env }) => json({ plans: await listPlans(env.DB) }) },
  {
    method: "GET",
    path: "/entitlements",
    handler: signedIn(async ({ env }, user) => json({ entitlements: await findEntitlements(env, user) })),
  },
  {
    method: "POST",
    path: "/ocr-scans",
    handler: signedIn(async ({ request, env }, user) => {
      const { id } = await readBody(request, ocrScanSchema);
      return json({ entitlements: await countOcrScan(env, user, id) });
    }),
  },
];
