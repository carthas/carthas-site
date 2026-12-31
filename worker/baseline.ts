import { api } from "./api.ts";

// First request handled in this isolate, not an inference from elapsed time.
let fresh = true;

export default {
  async fetch(request: Request) {
    const cold = fresh;
    fresh = false;
    const url = new URL(request.url);
    if (url.pathname !== "/api/contact" || request.method !== "POST" ||
        !(url.hostname === "127.0.0.1" || url.hostname.endsWith(".workers.dev"))) return api(404);
    const form = new URLSearchParams(await request.text());
    if (!form.get("name") || !form.get("email") || form.get("website") ||
        form.get("message")?.length !== 3900) return api(422);
    return api(303, { Location: "/contact/sent/", "X-Baseline-Cold": String(cold) });
  },
};
