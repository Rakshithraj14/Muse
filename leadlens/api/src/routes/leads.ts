import { notImplemented } from "../http";
import type { Route } from "../router";

export const leadRoutes: Route[] = [
  { method: "GET", path: "/leads", handler: notImplemented },
  { method: "POST", path: "/leads", handler: notImplemented },
  { method: "GET", path: "/leads/:id", handler: notImplemented },
  { method: "PATCH", path: "/leads/:id", handler: notImplemented },
  { method: "DELETE", path: "/leads/:id", handler: notImplemented },
];
