import type { Summary } from "../../chat/generated/message_format.ts";
import { day } from "../keys.ts";
import { words } from "../../site/words.ts";
import { identity, answerRows, type Memory, type Line } from "./guide.ts";

const pacific = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Los_Angeles",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const localDay = (now: number) => pacific.format(now);
// Pacific midnight can be 23 or 25 hours away. Both offsets are whole hours.
function pacificMidnight(now: number) {
  const utc = Math.floor(now / day) * day;
  for (const offset of [7, 8, 31, 32]) {
    const edge = utc + (offset * day) / 24;
    if (edge > now && localDay(edge) !== localDay(now)) return edge;
  }
  throw Error("Unknown Pacific date");
}

// The end of the second business day, Monday to Friday, in Pacific time.
export function replyBy(written: number) {
  let date = Date.parse(localDay(written));
  for (let left = 2; left;) {
    date += day;
    const weekday = new Date(date).getUTCDay();
    if (weekday !== 0 && weekday !== 6) --left;
  }
  // Noon in UTC is still the early morning of the same date in Pacific time.
  return pacificMidnight(date + day / 2) - 1;
}

// The phone's version-one record allows 200 characters for the lead and 300
// per answer. Mail uses the full source when the messages still exist.
const excerpt = (value: string, limit: number) =>
  value.length <= limit ? value : value.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/u, "") + "…";
export function answerList(lines: Line[], state: Memory, now: number, previous?: Summary): Summary {
  const address = identity(lines, state);
  const facts = answerRows(lines, state).map((row) => ({ ...row, value: excerpt(row.value, 300) }));
  const lead = { owner: 2, hiring: 9, "app-user": 12, other: 15 } as const;
  const first = state.answers[lead[state.kind]] ?? facts[0]?.message_id;
  const need = lines.find((line) => line.by === "visitor" && line.id === first)?.text.trim();
  const summary: Summary = {
    version: (previous?.version ?? 0) + 1,
    kind: state.kind,
    need: need ? excerpt(need.replace(/\s+/gu, " "), 200) : words("mail.summary.empty"),
    facts,
    unknown: [],
    ...address,
    written_at: now,
  };
  if (address.email || address.phone) summary.reply_by = previous?.reply_by ?? replyBy(now);
  return summary;
}
