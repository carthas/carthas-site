import { readFileSync } from "node:fs";
import type { App } from "../../site/apps.ts";

// The sample apps have no records of their own in Git. They all come from this one.
export const appRecord = () => "design/mockups/fixtures/app.json";

// checks/stages/__init__.py writes this file from that sample before each build.
export const records: App[] = JSON.parse(readFileSync(".tools/stage.json", "utf8"));
