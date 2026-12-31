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
