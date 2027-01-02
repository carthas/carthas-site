import type { APIRoute } from "astro";

// The browser draws the page behind a link once the visitor hovers over it or presses it.
export const GET: APIRoute = () => Response.json({
  prerender: [{ where: { href_matches: "/*" }, eagerness: "moderate" }],
});
