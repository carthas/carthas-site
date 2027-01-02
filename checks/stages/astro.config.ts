import { fileURLToPath } from "node:url";
import type { AstroUserConfig } from "astro";
import site from "../../astro.config.ts";

const stage = process.env.STAGE;
if (!stage) throw new Error("Missing stage");

// The site's own pages with the sample app in place of the published records. The output never enters dist/.
export default {
  ...site,
  outDir: `./.tools/stages/${stage}`,
  cacheDir: `./.tools/stages-cache/${stage}`,
  integrations: [],
  vite: {
    plugins: [{
      name: "sample-apps",
      enforce: "pre",
      resolveId: source => source === "./app-records.ts" ? fileURLToPath(new URL("records.ts", import.meta.url)) : undefined,
    }],
  },
} satisfies AstroUserConfig;
