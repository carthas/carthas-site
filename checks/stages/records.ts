import { readFileSync } from "node:fs";
import type { App } from "../../site/apps.ts";

// checks/stages/__init__.py writes this file from the design's sample app before each build.
/** The sample apps have no record of their own in Git. They come from this drawing's app. */
export const appRecord = () => "design/mockups/fixtures/app.json";

export const records: App[] = JSON.parse(readFileSync(".tools/stage.json", "utf8"));
