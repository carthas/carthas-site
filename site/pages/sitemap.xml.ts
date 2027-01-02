import { execFileSync } from "node:child_process";
import type { APIRoute } from "astro";
import { appPages } from "../apps.ts";
import { siteOrigin } from "../link.ts";
import { projects } from "../projects.ts";

// List only pages that may be indexed. Form results and the missing page stay out.
const pages = [
  "/", "/about/", "/contact/", "/privacy/", "/services/", "/work/",
  ...projects.map(({ slug }) => `/work/${slug}/`),
  ...appPages,
].sort();

export const GET: APIRoute = () => {
  // The shared deck is the only copy source for the empty slots. Page owners add their own inputs.
  const date = execFileSync("git", ["log", "-1", "--format=%cI", "--", "site/data/generated/en.json"],
    { encoding: "utf8" }).trim();
  if (!date || !Number.isFinite(Date.parse(date))) throw new Error("Missing Git content date");
  const entries = pages.map(path => `<url><loc>${siteOrigin}${path}</loc><lastmod>${date}</lastmod></url>`);
  return new Response('<?xml version="1.0" encoding="utf-8" standalone="yes"?>' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">' +
    entries.join("") + "</urlset>");
};
