import { errorResponse } from "./http";
import { handleRequest, type Env, type Route } from "./router";
import { authRoutes } from "./routes/auth";
import { healthRoutes } from "./routes/health";
import { leadRoutes } from "./routes/leads";

const routes: Route[] = [...healthRoutes, ...authRoutes, ...leadRoutes];

export default {
  async fetch(request, env): Promise<Response> {
    try {
      return await handleRequest(routes, request, env);
    } catch (error) {
      console.error(error);
      return errorResponse(500, "internal_error", "Something went wrong.");
    }
  },
} satisfies ExportedHandler<Env>;
