import { idSchema, z } from "@leadlens/shared/schemas";
import { deleteAccount } from "../account/delete";
import { exportAccount } from "../account/export";
import { notSignedIn, sessionUserId, signedIn } from "../auth/session";
import { json, parse } from "../http";
import type { Route } from "../router";

const deleteQuery = z.object({ deleteTeams: z.array(idSchema).max(100) });

export const accountRoutes: Route[] = [
  {
    method: "GET",
    path: "/account/export",
    handler: signedIn(async ({ env }, user) => {
      const data = await exportAccount(env.DB, user.id);
      if (!data) throw notSignedIn();
      return json(data, {
        headers: { "Content-Disposition": 'attachment; filename="leadlens-account.json"' },
      });
    }),
  },
  {
    // `?deleteTeams=<id>,<id>` names the teams that may go although others are in them. Not behind
    // `signedIn`, so that a request whose answer got lost is not refused when it is sent again.
    method: "DELETE",
    path: "/account",
    handler: async ({ request, env }) => {
      const userId = await sessionUserId(request, env);
      const teams = new URL(request.url).searchParams.get("deleteTeams");
      const { deleteTeams } = parse(deleteQuery, { deleteTeams: teams ? teams.split(",") : [] });
      await deleteAccount(env, userId, deleteTeams);
      return json({ deleted: true });
    },
  },
];
