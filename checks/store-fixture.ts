import { readFileSync } from "node:fs";
import type { HelloFrame, SayFrame, Summary } from "../chat/generated/message_format.ts";

const source: { want: string; why: string; text: string }[] = JSON.parse(
  readFileSync("design/contact/message-samples.json", "utf8"),
);
function example(why: string) {
  const row = source.find((item) => item.want === "ok" && item.why === why);
  if (!row) throw Error(`Missing shared example: ${why}`);
  return JSON.parse(row.text);
}
export const hello: HelloFrame = example("first connection of a visitor");
export const summary: Summary = example("a summary").events[0].summary;
export const visitor: SayFrame = example("a message");
export const reply: string = JSON.parse(
  readFileSync("design/mockups/fixtures/conversation.json", "utf8"),
)[2][1];
