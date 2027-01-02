import type { APIRoute } from "astro";
import { appRecord } from "../app-records.ts";
import { appPages, listed } from "../apps.ts";
import { changed, projectRecord } from "../changed.ts";
import { siteOrigin } from "../link.ts";
import { projects } from "../projects.ts";

const work = projects.map(({ slug }) => projectRecord(slug));
const studies = projects.filter(({ screen }) => screen === "case-study").map(({ slug }) => projectRecord(slug));
// List only pages that may be indexed, each with the records it shows. Form results and the missing page stay out.
const pages: [path: string, records?: string[]][] = [
  ["/"], ["/about/", studies], ["/contact/"], ["/privacy/"], ["/services/"], ["/work/", work],
  ...projects.map(({ slug }): [string, string[]] => [`/work/${slug}/`, [projectRecord(slug)]]),
  ...appPages.map((path): [string, string[]] =>
    [path, path === "/apps/" ? listed.map(({ slug }) => appRecord(slug)) : [appRecord(path.split("/")[2]!)]]),
];

export const GET: APIRoute = () => {
  const entries = pages.map(([path, records]) =>
    `<url><loc>${siteOrigin}${path}</loc><lastmod>${changed(records)}</lastmod></url>`).sort();
  return new Response('<?xml version="1.0" encoding="utf-8" standalone="yes"?>' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' + entries.join("") + "</urlset>");
};
