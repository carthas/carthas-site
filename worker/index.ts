import { api } from "./api.ts";
import { contact } from "./form.ts";
import { ownerMail, type MailBindings } from "./owner.ts";
import { Post } from "./post.ts";

interface Bindings extends MailBindings {
  ASSETS: { fetch(request: Request): Promise<Response> };
}

const post = new Post();

export default {
  async fetch(request: Request, env: Bindings, context: ExecutionContext): Promise<Response> {
    const { pathname } = new URL(request.url);
    // Non-navigation misses can reach the Worker even with a static 404 page.
    if (!pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
    if (pathname !== "/api/contact") return api(404);
    return contact(request, post, () => ownerMail(env), (work) => context.waitUntil(work));
  },
};
