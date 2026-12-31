import { readFileSync } from "node:fs";
import type { ComponentProps } from "astro/types";
import type ContactPanel from "../../site/components/ContactPanel.astro";
import type { Field } from "../../site/contact.ts";

type Input = {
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
