import { errorResponse } from "./http";

/** Bindings available to the Worker. D1 and R2 are added here in later tasks. */
export interface Env {}

export interface RouteContext {
  request: Request;
  env: Env;
  params: Record<string, string>;
}

export interface Route {
  method: string;
  /** Path with optional parameters, e.g. "/leads/:id". */
  path: string;
  handler: (context: RouteContext) => Response | Promise<Response>;
}

function splitPath(path: string): string[] {
  return path.split("/").filter(Boolean);
}

function matchPath(pattern: string, pathname: string): Record<string, string> | null {
  const expected = splitPath(pattern);
  const actual = splitPath(pathname);
  if (expected.length !== actual.length) return null;

  const params: Record<string, string> = {};
  for (const [i, part] of expected.entries()) {
    const value = actual[i]!;
    if (part.startsWith(":")) params[part.slice(1)] = value;
    else if (part !== value) return null;
  }
  return params;
}

export async function handleRequest(
  routes: readonly Route[],
  request: Request,
  env: Env,
): Promise<Response> {
  const { pathname } = new URL(request.url);
  const allowed: string[] = [];

  for (const route of routes) {
    const params = matchPath(route.path, pathname);
    if (!params) continue;
    if (route.method === request.method) return route.handler({ request, env, params });
    allowed.push(route.method);
  }

  if (allowed.length > 0) {
    return errorResponse(405, "method_not_allowed", "Method not allowed.", {
      Allow: allowed.join(", "),
    });
  }
  return errorResponse(404, "not_found", "Not found.");
}
