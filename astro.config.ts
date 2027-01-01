import { readFileSync, writeFileSync } from "node:fs";
import type { AstroIntegration } from "astro";
import { defineConfig } from "astro/config";
import { headers } from "./site/headers.ts";
import { siteOrigin } from "./site/link.ts";

const responseHeaders: AstroIntegration = {
  name: "response-headers",
  hooks: {
    // The policy hashes the finished page, so it can only be written after every page exists.
    "astro:build:done": ({ dir, pages }) => {
      const home = readFileSync(new URL("index.html", dir), "utf8");
      const documents = pages.filter(page => page.pathname !== "404/").map(page =>
        readFileSync(new URL(`${page.pathname}index.html`, dir), "utf8"));
      writeFileSync(new URL("_headers", dir), headers(home, documents));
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
  integrations: [responseHeaders],
});
