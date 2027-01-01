import { readFileSync } from "node:fs";
import type { ComponentProps } from "astro/types";
import type ContactPanel from "../../site/components/ContactPanel.astro";
import type About from "../../site/layouts/About.astro";
import type { Field } from "../../site/contact.ts";
import type { Preview, Study } from "../../site/projects.ts";

/** What the parts of one page state show, under the names of design/mockups/fixtures. */
export type Case = {
  screen: string;
  projects?: (Study | Preview)[];
  project?: Study | Preview;
  next?: { name: string; slug: string };
  profile?: ComponentProps<typeof About>["profile"];
  studies?: Study[];
  portrait?: string;
  chat?: boolean;
  questions?: { heading: string; reason: string }[];
};

type Input = {
  cases: Record<string, Case>;
  samples: Record<string, string[]>;
  longestEmail: string;
  footers: { screen: string; apps: { listed: boolean }[] }[];
  hostile: string[];
  panels: Record<string, ComponentProps<typeof ContactPanel>>;
  refusals: Record<string, Record<Field, string>>;
  drafts: string[];
  typed: string[];
};

// checks/components.py writes this file from the design tables before each staged build.
export const input: Input = JSON.parse(readFileSync(".tools/staged.json", "utf8"));
