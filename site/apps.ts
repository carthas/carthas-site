import { longDate } from "./dates.ts";
import { link } from "./link.ts";
import { records } from "./app-records.ts";
export { appRecord } from "./app-records.ts";

/** One app, under the names of design/scope.md. */
export interface App {
  slug: string;
  name: string;
  purpose: string;
  listed: boolean;
  app_store_url?: string;
  google_play_url?: string;
  collects: string;
  goes_to: string;
  delete: string;
  questions: { question: string; answer: string }[];
  devices: string;
  privacy_date: string;
}

const required = ["name", "purpose", "collects", "goes_to", "delete", "devices"] as const;
const stores = { app_store_url: "https://apps.apple.com/", google_play_url: "https://play.google.com/" } as const;

export function published(apps: readonly App[]) {
  const slugs = new Set<string>();
  for (const app of apps) {
    const { slug, listed, questions } = app;
    // A missing slug would pass the pattern as the word "undefined".
    if (!slug || !/^[a-z0-9-]+$/.test(slug) || slugs.has(slug)) throw new Error(`Invalid app slug: ${slug}`);
    slugs.add(slug);
    for (const field of required) {
      if (!app[field]?.trim()) throw new Error(`Missing ${field}: ${slug}`);
    }
    if (!questions?.length || questions.some(q => !q.question?.trim() || !q.answer?.trim())) {
      throw new Error(`Missing questions: ${slug}`);
    }
    longDate(app.privacy_date);
    for (const [field, store] of Object.entries(stores)) {
      const url = app[field as keyof typeof stores];
      if (url !== undefined && !link(url).startsWith(store)) throw new Error(`Invalid ${field}: ${slug}`);
    }
    if (typeof listed !== "boolean") throw new Error(`Invalid listed: ${slug}`);
    if (listed && !app.app_store_url && !app.google_play_url) throw new Error(`Listed without a store: ${slug}`);
  }
  const listed = apps.filter(app => app.listed);
  // Each app has both its pages before any store lists it, because the store's review opens them.
  const pages = apps.flatMap(({ slug }) => [`/apps/${slug}/privacy/`, `/apps/${slug}/support/`]);
  return { apps, listed, pages: listed.length ? ["/apps/", ...pages] : pages };
}

export const { apps, listed, pages: appPages } = published(records);
