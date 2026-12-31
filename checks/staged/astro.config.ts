import type { AstroUserConfig } from "astro";
import site from "../../astro.config.ts";

// Examples and later pages, drawn by the site's own components. The output never enters dist/.
export default {
  ...site,
  srcDir: "./checks/staged",
  outDir: "./.tools/staged",
  cacheDir: "./.tools/staged-cache",
  integrations: [],
} satisfies AstroUserConfig;
