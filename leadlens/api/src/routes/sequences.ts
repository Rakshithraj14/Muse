import { followUpDaySchema, followUpDraftPatchSchema, idSchema } from "@leadlens/shared/schemas";
import { signedIn } from "../auth/session";
import { requireOutreach } from "../billing/entitlement";
import { json, parse, readBody } from "../http";
import {
  createSequence,
  haltSequence,
  listSequences,
  sendSequenceStep,
  updateStepDraft,
} from "../mail/sequences";
import type { Route } from "../router";

/** Writing and sending need a paid plan. Reading, stopping and noting a reply always work. */
export const sequenceRoutes: Route[] = [
  {
    method: "GET",
    path: "/sequences",
    handler: signedIn(async ({ request, env }, user) => {
      const leadIdParam = new URL(request.url).searchParams.get("leadId");
      const leadId = leadIdParam ? parse(idSchema, leadIdParam) : null;
      return json({ sequences: await listSequences(env.DB, user.id, leadId) });
    }),
  },
  {
    method: "POST",
    path: "/leads/:id/sequence",
    handler: signedIn(async ({ env, params }, user) => {
      await requireOutreach(env, user);
      const leadId = parse(idSchema, params.id);
      return json({ sequence: await createSequence(env.DB, user, leadId) }, { status: 201 });
    }),
  },
  {
    method: "PATCH",
    path: "/sequences/:id/steps/:day",
    handler: signedIn(async ({ request, env, params }, user) => {
      await requireOutreach(env, user);
      const sequenceId = parse(idSchema, params.id);
      const day = parse(followUpDaySchema, Number(params.day));
      const patch = await readBody(request, followUpDraftPatchSchema);
      return json({ sequence: await updateStepDraft(env.DB, user.id, sequenceId, day, patch) });
    }),
  },
  {
    method: "POST",
    path: "/sequences/:id/steps/:day/send",
    handler: signedIn(async ({ env, params }, user) => {
      await requireOutreach(env, user);
      const sequenceId = parse(idSchema, params.id);
      const day = parse(followUpDaySchema, Number(params.day));
      return json({ sequence: await sendSequenceStep(env, user, sequenceId, day) });
    }),
  },
  {
    method: "POST",
    path: "/sequences/:id/reply",
    handler: signedIn(async ({ env, params }, user) => {
      const sequenceId = parse(idSchema, params.id);
      return json({ sequence: await haltSequence(env.DB, user.id, sequenceId, "replied") });
    }),
  },
  {
    method: "POST",
    path: "/sequences/:id/stop",
    handler: signedIn(async ({ env, params }, user) => {
      const sequenceId = parse(idSchema, params.id);
      return json({ sequence: await haltSequence(env.DB, user.id, sequenceId, "stopped") });
    }),
  },
];
