import type { APIRoute } from "astro";
import { siteOrigin } from "../link.ts";

export const GET: APIRoute = () => new Response([
  "User-agent: *", "Content-Signal: search=yes, ai-input=yes, ai-train=yes", "Allow: /", "",
  `Sitemap: ${siteOrigin}/sitemap.xml`, "",
].join("\n"));
