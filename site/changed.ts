import { execFileSync } from "node:child_process";

const shared = ["site/data/generated/en.json", "site/data/generated/profile.json"];

export const projectRecord = (slug: string) => `design/content/work/${slug}/index.json`;

/** When the words of a page last changed: the newest commit to the shared words or to the page's own records. */
export function changed(records: readonly string[] = []) {
  // Git answers for a missing file with the others' date, so a moved record would go unnoticed.
  for (const file of records) execFileSync("git", ["ls-files", "--error-unmatch", "--", file], { stdio: "pipe" });
  const date = execFileSync("git", ["log", "-1", "--format=%cI", "--", ...shared, ...records], { encoding: "utf8" }).trim();
  if (!Number.isFinite(Date.parse(date))) throw new Error("Missing Git content date");
  return date;
}
