import { readFileSync } from "node:fs";

type Input = {
  samples: Record<string, string[]>;
  longestEmail: string;
  footers: { screen: string; apps: { listed: boolean }[] }[];
  hostile: string[];
};

// checks/components.py writes this file from the design tables before each staged build.
export const input: Input = JSON.parse(readFileSync(".tools/staged.json", "utf8"));
