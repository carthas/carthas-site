import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { AstroIntegration } from "astro";
import { defineConfig } from "astro/config";
import { chatScript, formScript } from "./site/form-script.ts";
import { headers } from "./site/headers.ts";
import { siteOrigin } from "./site/link.ts";
import { reasons, refusedModule } from "./site/refused.ts";
import { themeScript } from "./site/theme.ts";

const scripts = [themeScript(), formScript, chatScript];
const refused = new URL(".tools/refused.ts", import.meta.url);

const finishedPages: AstroIntegration = {
  name: "finished-pages",
  hooks: {
    "astro:config:setup": ({ injectRoute }) => {
      injectRoute({ pattern: "/refused/[reason]", entrypoint: new URL("site/refused/[reason].astro", import.meta.url) });
    },
    "astro:build:start": () => rmSync(refused, { force: true }),
    // Both steps hash the finished pages, so they can only run after every page exists.
    "astro:build:done": ({ dir, pages }) => {
      const html = new Map(pages.filter(({ pathname }) => pathname !== "404/").map(({ pathname }) =>
        ["/" + pathname, readFileSync(new URL(`${pathname}index.html`, dir), "utf8")]));
      // Message not sent answers a refused POST, so no address may open it. It is built like
      // every page, then goes to the service and leaves nothing in the public files.
      const made = Object.fromEntries(reasons.map(reason => {
        const path = `/refused/${reason}/`, page = html.get(path);
        if (!page) throw new Error(`Missing refused page: ${reason}`);
        html.delete(path);
        return [reason, page];
      })) as Record<typeof reasons[number], string>;
      rmSync(new URL("refused/", dir), { recursive: true });
      mkdirSync(new URL(".", refused), { recursive: true });
      writeFileSync(refused, refusedModule(made, scripts));
      writeFileSync(new URL("_headers", dir), headers(html, scripts));
    },
  },
};

// Leave trailingSlash at its default: "always" makes the font address a 404 in development.
export default defineConfig({
  site: siteOrigin,
  srcDir: "./site",
  publicDir: "./site/public",
  devToolbar: { enabled: false },
  prerenderConflictBehavior: "error",
  server: { host: "127.0.0.1", port: 4173 },
  integrations: [finishedPages],
});
