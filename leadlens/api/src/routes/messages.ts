import type { MessageMatrix } from "@leadlens/shared";
import { cloneDefaultMessageMatrix } from "@leadlens/shared/messages";
import { messageMatrixSchema } from "@leadlens/shared/schemas";
import { signedIn } from "../auth/session";
import { json, readBody } from "../http";
import type { Route } from "../router";

interface MessageRow {
  matrix_json: string;
}

async function findMessageMatrix(db: D1Database, userId: string): Promise<{ matrix: MessageMatrix; isCustom: boolean }> {
  const row = await db
    .prepare("SELECT matrix_json FROM message_templates WHERE user_id = ?1")
    .bind(userId)
    .first<MessageRow>();
  if (!row) return { matrix: cloneDefaultMessageMatrix(), isCustom: false };
  try {
    const parsed = messageMatrixSchema.safeParse(JSON.parse(row.matrix_json));
    if (parsed.success) return { matrix: parsed.data, isCustom: true };
  } catch {
    // Fall back safely if stored JSON is corrupted.
  }
  console.warn(`Invalid message_templates row for user ${userId}; returning defaults.`);
  return { matrix: cloneDefaultMessageMatrix(), isCustom: false };
}

export const messageRoutes: Route[] = [
  {
    method: "GET",
    path: "/message-templates",
    handler: signedIn(async ({ env }, user) => json(await findMessageMatrix(env.DB, user.id))),
  },
  {
    method: "PUT",
    path: "/message-templates",
    handler: signedIn(async ({ request, env }, user) => {
      const matrix = await readBody(request, messageMatrixSchema);
      await env.DB.prepare(
        `INSERT INTO message_templates (user_id, matrix_json, updated_at)
         VALUES (?1, ?2, ?3)
         ON CONFLICT (user_id) DO UPDATE SET
           matrix_json = excluded.matrix_json,
           updated_at = excluded.updated_at`,
      )
        .bind(user.id, JSON.stringify(matrix), new Date().toISOString())
        .run();
      return json({ matrix, isCustom: true });
    }),
  },
  {
    method: "DELETE",
    path: "/message-templates",
    handler: signedIn(async ({ env }, user) => {
      await env.DB.prepare("DELETE FROM message_templates WHERE user_id = ?1").bind(user.id).run();
      return json({ matrix: cloneDefaultMessageMatrix(), isCustom: false });
    }),
  },
];
