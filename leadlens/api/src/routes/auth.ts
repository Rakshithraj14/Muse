import type { Session } from "@leadlens/shared";
import { googleSignInSchema } from "@leadlens/shared/schemas";
import { verifyGoogleToken } from "../auth/google";
import { createSession, signedIn } from "../auth/session";
import { saveUser } from "../auth/users";
import { json, readBody } from "../http";
import type { Route } from "../router";

// There is no sign-out route: sessions are not stored, so the app just forgets its token.
export const authRoutes: Route[] = [
  {
    method: "POST",
    path: "/auth/google",
    handler: async ({ request, env }) => {
      const { credential } = await readBody(request, googleSignInSchema);
      const user = await saveUser(env.DB, await verifyGoogleToken(credential, env));
      return json({ ...(await createSession(user.id, env)), user } satisfies Session);
    },
  },
  { method: "GET", path: "/auth/me", handler: signedIn((_context, user) => json({ user })) },
];
