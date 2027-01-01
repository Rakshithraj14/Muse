import {
  companyProfileLookupSchema,
  companyProfileSchema,
  eventPosterSchema,
  eventSummaryRequestSchema,
  scanSchema,
  scoreLeadSchema,
} from "@leadlens/shared/schemas";
import { findProfile, saveProfile } from "../ai/company-profile";
import { fetchCompanyProfile } from "../ai/company-profile-ai";
import { extractEventPoster, summarizeEvent } from "../ai/event-ai";
import { scanCard } from "../ai/scan";
import { getScanQuota } from "../ai/scan-quota";
import { scoreLead } from "../ai/score-lead";
import { signedIn } from "../auth/session";
import { json, readBody } from "../http";
import type { Route } from "../router";

/** Room for the largest image and the rest of the request. */
const MAX_SCAN_BYTES = 5_700_000;

export const scanRoutes: Route[] = [
  {
    method: "GET",
    path: "/ai/quota",
    handler: signedIn(async ({ env }, user) => json({ quota: await getScanQuota(env, user.id) })),
  },
  {
    method: "POST",
    path: "/ai/scan",
    handler: signedIn(async ({ request, env }, user) =>
      json(await scanCard(env, user, await readBody(request, scanSchema, MAX_SCAN_BYTES))),
    ),
  },
  {
    method: "POST",
    path: "/ai/score-lead",
    handler: signedIn(async ({ request, env }, user) =>
      json(await scoreLead(env, user, await readBody(request, scoreLeadSchema))),
    ),
  },
  {
    method: "POST",
    path: "/ai/event-poster",
    handler: signedIn(async ({ request, env }, user) =>
      json(await extractEventPoster(env, user, await readBody(request, eventPosterSchema, MAX_SCAN_BYTES))),
    ),
  },
  {
    method: "POST",
    path: "/ai/event-summary",
    handler: signedIn(async ({ request, env }, user) =>
      json(await summarizeEvent(env, user, await readBody(request, eventSummaryRequestSchema))),
    ),
  },
  {
    method: "POST",
    path: "/ai/company-profile",
    handler: signedIn(async ({ request, env }, user) => {
      const { company, website } = await readBody(request, companyProfileLookupSchema);
      return json(await fetchCompanyProfile(env, user, company, website));
    }),
  },
  {
    method: "GET",
    path: "/company-profile",
    handler: signedIn(async ({ env }, user) => json({ profile: await findProfile(env.DB, user.id) })),
  },
  {
    method: "PUT",
    path: "/company-profile",
    handler: signedIn(async ({ request, env }, user) => {
      const profile = await readBody(request, companyProfileSchema);
      await saveProfile(env.DB, user.id, profile);
      return json({ profile });
    }),
  },
];
