import { notImplemented } from "../http";
import type { Route } from "../router";

export const authRoutes: Route[] = [
  // Current session
  { method: "GET", path: "/auth", handler: notImplemented },
  // Google sign-in (basic profile only)
  { method: "GET", path: "/auth/google", handler: notImplemented },
  { method: "GET", path: "/auth/google/callback", handler: notImplemented },
  { method: "POST", path: "/auth/logout", handler: notImplemented },
];
