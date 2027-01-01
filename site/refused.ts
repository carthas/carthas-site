import { room, type Problem, type Typed } from "./contact.ts";
import { policy } from "./headers.ts";
import { words } from "./words.ts";

export const reasons = ["name", "email", "message-empty", "message-long", "sending"] as const satisfies readonly (Problem | "sending")[];
type Reason = typeof reasons[number];

/** One character too many, so that the line with the count can be drawn at all. */
const long = "x".repeat(room("") + 1);

/** What stands in each field until the service puts the visitor's words there. */
export const blanks = (reason: Reason): Typed =>
  ({ name: "%name%", email: "%email%", message: reason === "message-long" ? long : "%message%" });

/** The module that the service imports: each finished page with a mark for every part it fills in. */
export function refusedModule(pages: Record<Reason, string>, scripts: readonly string[]) {
  const filled = reasons.map(reason => {
    const line = reason === "message-long" ? words(`contact-failed.reason.${reason}`, { count: 1 })
      : words(`contact-failed.reason.${reason}`);
    const page = pages[reason].replace(line, () => "%reason%").replace(long, () => "%message%");
    const marks = (page.match(/%(?:reason|name|email|message)%/g) ?? []).sort().join(" ");
    if (marks !== "%email% %message% %name% %reason%") throw new Error(`Cannot fill in the refused page: ${reason}`);
    const [start = "", rest = ""] = page.split(/(?=<main)/), [main = "", end = ""] = rest.split(/(?<=<\/main>)/);
    return { reason, start, main, end };
  });
  const [{ start, end }] = filled as [typeof filled[0]];
  // The frame is most of each page, so the service carries it once.
  if (!end || filled.some(page => page.start !== start || page.end !== end)) throw new Error("Refused pages differ");
  return [
    "// Made by the site's build. Do not edit.",
    `export const policy = ${JSON.stringify(policy(start, scripts))};`,
    `export const start = ${JSON.stringify(start)};`,
    `export const forms = ${JSON.stringify(Object.fromEntries(filled.map(page => [page.reason, page.main])), null, 2)};`,
    `export const end = ${JSON.stringify(end)};`, "",
  ].join("\n");
}
