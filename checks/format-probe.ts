import { readFileSync } from "node:fs";
import { decode, formatVersion, read, type Direction } from "../chat/generated/message_format.ts";
import * as visitor from "../chat/generated/visitor_format.ts";

for (const line of readFileSync(0, "utf8").trimEnd().split("\n")) {
  const { text, direction }: { text: string; direction?: Direction } = JSON.parse(line);
  const result = direction ? decode(text, direction) : { verdict: read(text) };
  const browser = direction === "visitor" || direction === "service-to-visitor"
    ? visitor.decode(text, direction) : undefined;
  console.log(JSON.stringify({ ...result, version: formatVersion, browser }));
}
