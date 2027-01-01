import {
  idSchema,
  workspaceCreateSchema,
  workspaceInviteSchema,
  workspaceMergeSchema,
  workspaceTransferSchema,
} from "@leadlens/shared/schemas";
import { signedIn } from "../auth/session";
import { HttpError, json, parse, readBody } from "../http";
import type { Env, Route } from "../router";
import {
  acceptInvite,
  acceptTeam,
  createWorkspace,
  endOffer,
  getWorkspace,
  inviteMember,
  joinByLink,
  listInvitations,
  listInvites,
  listWorkspaceLeads,
  listWorkspaces,
  mergeLeads,
  offerTeam,
  readLink,
  removeLink,
  removeMember,
  replaceLink,
  revokeInvite,
  shareLeadWithWorkspace,
  unshareLead,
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
      const { id, name } = await readBody(request, workspaceCreateSchema);
      return json({ workspace: await createWorkspace(env.DB, user, name, id) }, { status: 201 });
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
      const { email } = await readBody(request, workspaceInviteSchema);
      return json({ invite: await inviteMember(env.DB, user.id, id, email) }, { status: 201 });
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
  {
    method: "DELETE",
    path: "/workspaces/:id/leads/:userId/:leadId",
    handler: signedIn(async ({ env, params }, user) => {
      requireEnabled(env);
      const id = parse(idSchema, params.id);
      const leadId = parse(idSchema, params.leadId);
      await unshareLead(env.DB, user.id, id, params.userId!, leadId);
      return json({ ok: true });
    }),
  },
  {
    method: "POST",
    path: "/workspaces/:id/merge",
    handler: signedIn(async ({ request, env, params }, user) => {
      requireEnabled(env);
      const id = parse(idSchema, params.id);
      await mergeLeads(env.DB, user.id, id, await readBody(request, workspaceMergeSchema));
      return json({ ok: true });
    }),
  },
  {
    method: "POST",
    path: "/workspaces/:id/transfer",
    handler: signedIn(async ({ request, env, params }, user) => {
      requireEnabled(env);
      const id = parse(idSchema, params.id);
      const { userId } = await readBody(request, workspaceTransferSchema);
      return json({ workspace: await offerTeam(env.DB, user.id, id, userId) }, { status: 201 });
    }),
  },
  {
    method: "DELETE",
    path: "/workspaces/:id/transfer",
    handler: signedIn(async ({ env, params }, user) => {
      requireEnabled(env);
      return json({ workspace: await endOffer(env.DB, user.id, parse(idSchema, params.id)) });
    }),
  },
  {
    method: "POST",
    path: "/workspaces/:id/transfer/accept",
    handler: signedIn(async ({ env, params }, user) => {
      requireEnabled(env);
      return json({ workspace: await acceptTeam(env.DB, user, parse(idSchema, params.id)) });
    }),
  },
  {
    method: "GET",
    path: "/workspaces/:id/invites",
    handler: signedIn(async ({ env, params }, user) => {
      requireEnabled(env);
      return json(await listInvites(env.DB, user.id, parse(idSchema, params.id)));
    }),
  },
  {
    method: "DELETE",
    path: "/workspaces/:id/invites/:inviteId",
    handler: signedIn(async ({ env, params }, user) => {
      requireEnabled(env);
      const id = parse(idSchema, params.id);
      await revokeInvite(env.DB, user.id, id, parse(idSchema, params.inviteId));
      return json({ ok: true });
    }),
  },
  {
    method: "POST",
    path: "/workspaces/:id/link",
    handler: signedIn(async ({ env, params }, user) => {
      requireEnabled(env);
      return json({ link: await replaceLink(env.DB, user.id, parse(idSchema, params.id)) }, { status: 201 });
    }),
  },
  {
    method: "DELETE",
    path: "/workspaces/:id/link",
    handler: signedIn(async ({ env, params }, user) => {
      requireEnabled(env);
      await removeLink(env.DB, user.id, parse(idSchema, params.id));
      return json({ ok: true });
    }),
  },
  {
    method: "GET",
    path: "/workspace-invitations",
    handler: signedIn(async ({ env }, user) => {
      requireEnabled(env);
      return json({ invitations: await listInvitations(env.DB, user) });
    }),
  },
  {
    method: "GET",
    path: "/workspace-links/:code",
    handler: signedIn(async ({ env, params }) => {
      requireEnabled(env);
      return json({ invitation: await readLink(env.DB, parse(idSchema, params.code)) });
    }),
  },
  {
    method: "POST",
    path: "/workspace-links/:code/join",
    handler: signedIn(async ({ env, params }, user) => {
      requireEnabled(env);
      return json({ workspace: await joinByLink(env.DB, user, parse(idSchema, params.code)) });
    }),
  },
];
