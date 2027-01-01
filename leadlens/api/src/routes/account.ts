import { idSchema, z } from "@leadlens/shared/schemas";
import { deleteAccount } from "../account/delete";
import { exportAccount, exportAccountCsv } from "../account/export";
import { notSignedIn, sessionUserId, signedIn } from "../auth/session";
import { json, parse } from "../http";
import type { Route } from "../router";

const exportQuery = z.object({ format: z.enum(["json", "csv"]).default("json") });
const deleteQuery = z.object({ deleteTeams: z.array(idSchema).max(100) });

export const accountRoutes: Route[] = [
  {
    method: "GET",
    path: "/account/export",
    handler: signedIn(async ({ request, env }, user) => {
      const rawFormat = new URL(request.url).searchParams.get("format") ?? undefined;
      const { format } = parse(exportQuery, { format: rawFormat });
      const data = await exportAccount(env.DB, user.id);
      if (!data) throw notSignedIn();
      if (format === "csv") {
        return new Response(exportAccountCsv(data), {
          status: 200,
          headers: {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": 'attachment; filename="leadlens-account.csv"',
          },
        });
      }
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
