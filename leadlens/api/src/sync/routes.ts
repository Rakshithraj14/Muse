import type { User } from "@leadlens/shared";
import { idSchema, z } from "@leadlens/shared/schemas";
import { signedIn } from "../auth/session";
import { HttpError, json, parse, readBody } from "../http";
import type { Route, RouteContext } from "../router";
import { SyncStore, type SyncTable } from "./store";

const listQuery = z.object({
  after: z.string().regex(/^\d{1,15}\.[0-9a-f]{32}$/, "Must be a cursor from an earlier answer").nullable(),
  limit: z.coerce.number().int().min(1).max(500),
});
const deleteQuery = z.object({
  version: z.string("Required").regex(/^\d{1,15}$/, "Must be a version number").transform(Number),
});

/** A lead with 50 full voice notes takes 300 kB in scripts like Devanagari, at 3 bytes per letter. */
const MAX_RECORD_BYTES = 400_000;

interface Schemas {
  create: z.ZodType<any>;
  patch: z.ZodType<any>;
}

/** List, read, create, change and delete for one synced table. */
export function syncRoutes<Item>(table: SyncTable<Item>, schemas: Schemas): Route[] {
  const path = `/${table.name}`;
  const store = ({ env }: RouteContext, user: User) => new SyncStore(env.DB, table, user.id);

  return [
    {
      method: "GET",
      path,
      handler: signedIn(async (context, user) => {
        const query = new URL(context.request.url).searchParams;
        const { after, limit } = parse(listQuery, {
          after: query.get("after"),
          limit: query.get("limit") ?? 100,
        });
        return json(await store(context, user).list(after, limit));
      }),
    },
    {
      method: "POST",
      path,
      handler: signedIn(async (context, user) => {
        const body = await readBody(context.request, schemas.create, MAX_RECORD_BYTES);
        const { item, created } = await store(context, user).create(body);
        return json(item, { status: created ? 201 : 200 });
      }),
    },
    {
      method: "GET",
      path: `${path}/:id`,
      handler: signedIn(async (context, user) => json(await store(context, user).get(idOf(context)))),
    },
    {
      method: "PATCH",
      path: `${path}/:id`,
      handler: signedIn(async (context, user) => {
        const id = idOf(context);
        const body = await readBody(context.request, schemas.patch, MAX_RECORD_BYTES);
        return json(await store(context, user).update(id, body));
      }),
    },
    {
      method: "DELETE",
      path: `${path}/:id`,
      handler: signedIn(async (context, user) => {
        const id = idOf(context);
        const query = new URL(context.request.url).searchParams;
        const { version } = parse(deleteQuery, { version: query.get("version") ?? undefined });
        const item = await store(context, user).remove(id, version);
        await table.afterDelete?.(context.env, user.id, item);
        return json(item);
      }),
    },
  ];
}

function idOf({ params }: RouteContext): string {
  const id = idSchema.safeParse(params.id);
  if (!id.success) throw new HttpError(404, "not_found", "Not found.");
  return id.data;
}
