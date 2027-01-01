import { end, forms, policy, start } from "../.tools/refused.ts";
import { room, type Problem, type Typed } from "../site/contact.ts";
import { words } from "../site/words.ts";
import { api } from "./api.ts";

const entities: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
const escape = (text: string) => text.replace(/[&<>"']/g, (sign) => entities[sign]!);

/** Message not sent, with every word back in its field. */
export function refused(reason: Problem | "sending", typed: Typed) {
  const line =
    reason === "message-long"
      ? words(`contact-failed.reason.${reason}`, { count: -room(typed.message) })
      : words(`contact-failed.reason.${reason}`);
  const parts: Record<string, string> = { ...typed, reason: line };
  // One pass over the built page, so typed words that look like a mark stay words.
  const main = forms[reason].replace(/%(reason|name|email|message)%/g, (_, part: string) =>
    escape(parts[part]!),
  );
  // The static pages get these from _headers, which never reaches an answer of the Worker.
  const headers = {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": policy,
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  };
  return api(reason === "sending" ? 503 : 422, headers, start + main + end);
}
