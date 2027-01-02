import type { App } from "./apps.ts";
import reader from "../design/content/apps/lesswrong-reader/index.json" with { type: "json" };

export const appRecord = (slug: string) => `design/content/apps/${slug}/index.json`;

// Publication is explicit: adding a draft beside the records must not create a public route.
export const records: App[] = [reader];
