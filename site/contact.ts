/** One line of a chat, oldest first. A person joins only once the Carthas app works. */
export type Entry =
  | { by: "agent" | "visitor"; text: string; time?: string }
  | { by: "person"; person: string; text: string; time: string }
  | { by: "event"; event: "joined" | "left"; person: string };

export const fields = ["name", "email", "message"] as const;
export type Field = typeof fields[number];

// The wire contract counts a message in UTF-16 units. Any other count would promise room that the service refuses.
const longest = 4000;
/** From this many characters left, the line under the chat's box counts them. */
export const countedFrom = 200;

/** How many characters a message has left. A negative number is how many are too many. */
export function room(text: string) {
  return longest - text.length;
}

/** Why a message cannot go yet, in the order of the fields. */
export type Problem = "name" | "email" | "message-empty" | "message-long";
export type Typed = Record<Field, string>;
/** The most characters of the one-line fields. Together with the message they fit the longest mail. */
export const most = { name: 120, email: 254 } as const;
/** Where an accepted message leads. */
export const sentPage = "/contact/sent/";
/** The header that carries the id of a message there and back. An answer without it is not the site's own. */
export const mark = "Carthas-Message";

/** The name as one line, so that it cannot pass for another line of the mail. */
export function oneLine(text: string) {
  return text.replace(/[\s\p{Cc}]+/gu, " ").trim();
}

// The address rule of the HTML standard, which browsers apply while scripts are off.
const label = "[a-z\\d](?:[a-z\\d-]{0,61}[a-z\\d])?";
const pattern = new RegExp(`^[\\w.!#$%&'*+/=?^\`{|}~-]+@${label}(?:\\.${label})*$`, "i");

/** The address as mail programs write it, or nothing when it is not one. */
export function address(text: string) {
  const at = text.lastIndexOf("@");
  let domain = text.slice(at + 1);
  // Firefox posts an international domain as typed, and mail needs its ASCII form.
  // URL would drop or cut at the excluded characters instead of refusing them.
  if (/[^\0-\x7f]/.test(domain) && !/[\s\p{Cc}/\\:?#]/u.test(domain) && URL.canParse(`https://${domain}`)) {
    domain = new URL(`https://${domain}`).hostname;
  }
  const email = text.slice(0, at + 1) + domain;
  return email.length <= most.email && pattern.test(email) ? email : undefined;
}

/** The page's script and the service both ask here, so they never differ about a field. */
export function problems(typed: Typed): Problem[] {
  const found: Problem[] = [];
  if (!oneLine(typed.name) || typed.name.length > most.name) found.push("name");
  if (!address(typed.email)) found.push("email");
  if (!typed.message.trim()) found.push("message-empty");
  else if (room(typed.message) < 0) found.push("message-long");
  return found;
}
