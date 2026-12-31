import { idSchema, workspaceCreateSchema, workspaceInviteSchema } from "@leadlens/shared/schemas";
import { signedIn } from "../auth/session";
import { HttpError, json, parse, readBody } from "../http";
import type { Env, Route } from "../router";
import {
  acceptInvite,
  createWorkspace,
  getWorkspace,
  inviteMember,
  listWorkspaceLeads,
  listWorkspaces,
  removeMember,
  shareLeadWithWorkspace,
} from "../workspaces/store";

function requireEnabled(env: Env): void {
  if (env.WORKSPACES_ENABLED !== "true") {
    throw new HttpError(404, "feature_disabled", "Team workspaces are not enabled yet.");
  }
}

export const workspaceRoutes: Route[] = [
  {
    method: "GET",
    path: "/workspaces",
    handler: signedIn(async ({ env }, user) => {
      requireEnabled(env);
      return json({ workspaces: await listWorkspaces(env.DB, user.id) });
    }),
  },
  {
    method: "POST",
    path: "/workspaces",
    handler: signedIn(async ({ request, env }, user) => {
      requireEnabled(env);
      const { name } = await readBody(request, workspaceCreateSchema);
      return json({ workspace: await createWorkspace(env.DB, user, name) }, { status: 201 });
    }),
  },
  {
    method: "GET",
    path: "/workspaces/:id",
    handler: signedIn(async ({ env, params }, user) => {
      requireEnabled(env);
      const id = parse(idSchema, params.id);
      return json({ workspace: await getWorkspace(env.DB, user.id, id) });
    }),
  },
  {
    method: "POST",
    path: "/workspaces/:id/invites",
    handler: signedIn(async ({ request, env, params }, user) => {
      requireEnabled(env);
      const id = parse(idSchema, params.id);
      const { email, role } = await readBody(request, workspaceInviteSchema);
      return json({ invite: await inviteMember(env.DB, user.id, id, email, role) }, { status: 201 });
    }),
  },
  {
    method: "POST",
    path: "/workspaces/:id/join",
    handler: signedIn(async ({ env, params }, user) => {
      requireEnabled(env);
      const id = parse(idSchema, params.id);
      return json({ workspace: await acceptInvite(env.DB, user, id) });
    }),
  },
  {
    method: "DELETE",
    path: "/workspaces/:id/members/:userId",
    handler: signedIn(async ({ env, params }, user) => {
      requireEnabled(env);
      const id = parse(idSchema, params.id);
      const workspace = await removeMember(env.DB, user.id, id, params.userId!);
      return json({ workspace });
    }),
  },
  {
    method: "POST",
    path: "/workspaces/:id/leads/:leadId/share",
    handler: signedIn(async ({ env, params }, user) => {
      requireEnabled(env);
      const id = parse(idSchema, params.id);
      const leadId = parse(idSchema, params.leadId);
      return json({ lead: await shareLeadWithWorkspace(env.DB, user.id, id, leadId) });
    }),
  },
  {
    method: "GET",
    path: "/workspaces/:id/leads",
    handler: signedIn(async ({ request, env, params }, user) => {
      requireEnabled(env);
      const id = parse(idSchema, params.id);
      const scannedBy = new URL(request.url).searchParams.get("scannedBy");
      return json({ leads: await listWorkspaceLeads(env.DB, user.id, id, scannedBy) });
    }),
  },
];
