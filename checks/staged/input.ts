import { readFileSync } from "node:fs";
import type { ComponentProps } from "astro/types";
import type ContactPanel from "../../site/components/ContactPanel.astro";
import type { Field } from "../../site/contact.ts";

type Project = {
  slug: string;
  name: string;
  status: string;
  problem: string;
  planned?: string[];
  planned_close?: string;
  numbers?: { value: string; label: string }[];
  measured_on?: string;
  measured_note?: string;
  diagram_text?: string;
  decisions?: { heading: string; reason: string }[];
  pictures?: { file: string; file_dark: string; alt: string; caption: string }[];
};

/** What the parts of one page state show, under the names of design/mockups/fixtures. */
export type Case = {
  screen: string;
  projects?: Project[];
  project?: Project;
  portrait?: string;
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
