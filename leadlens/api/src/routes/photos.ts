import { idSchema } from "@leadlens/shared/schemas";
import { signedIn } from "../auth/session";
import { HttpError, json, parse } from "../http";
import {
  deleteLeadPhoto,
  getLeadPhoto,
  normalizeImageType,
  readPhotoBytes,
  uploadLeadPhoto,
} from "../media/photos";
import type { Route } from "../router";

export const photoRoutes: Route[] = [
  {
    method: "PUT",
    path: "/leads/:id/photo",
    handler: signedIn(async ({ request, env, params }, user) => {
      if (user.plan === "free") {
        throw new HttpError(402, "plan_required", "Cloud photo storage is part of the paid plans.");
      }
      const id = parse(idSchema, params.id);
      const mimeType = normalizeImageType(request.headers.get("Content-Type"));
      const bytes = await readPhotoBytes(request);
      return json(await uploadLeadPhoto(env, user.id, id, bytes, mimeType));
    }),
  },
  {
    method: "GET",
    path: "/leads/:id/photo",
    handler: signedIn(async ({ env, params }, user) => {
      const id = parse(idSchema, params.id);
      return getLeadPhoto(env, user.id, id);
    }),
  },
  {
    method: "DELETE",
    path: "/leads/:id/photo",
    handler: signedIn(async ({ env, params }, user) => {
      const id = parse(idSchema, params.id);
      return json(await deleteLeadPhoto(env, user.id, id));
    }),
  },
];
