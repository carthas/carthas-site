import { readFileSync } from "node:fs";
import type { App } from "../../site/apps.ts";

// checks/stages/__init__.py writes this file from the design's sample app before each build.
export const records: App[] = JSON.parse(readFileSync(".tools/stage.json", "utf8"));
