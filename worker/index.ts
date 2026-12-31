import { api } from "./api.ts";

interface Bindings {
  ASSETS: { fetch(request: Request): Promise<Response> };
}

export default {
  async fetch(request: Request, env: Bindings): Promise<Response> {
    // Non-navigation misses can reach the Worker even with a static 404 page.
    if (!new URL(request.url).pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
    return api(404);
  },
};
