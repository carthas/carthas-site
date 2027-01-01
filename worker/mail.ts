import type { Conversation, Fact, Summary } from "../chat/generated/message_format.ts";
import { words } from "../site/words.ts";

import type { Mail } from "./owner.ts";

// A row names what to say, never the visitor's words. The text is made at the
// moment of sending, so a deleted summary cannot leave with a delayed mail.
export type Notice =
  { kind: "began"; at: number } | { kind: "summary"; chat: string } | { kind: "offline" } | { kind: "back" };

const zone = { timeZone: "America/Los_Angeles", weekday: "long", month: "long", day: "numeric" } as const;
const date = new Intl.DateTimeFormat("en-US", zone);
const moment = new Intl.DateTimeFormat("en-US", { ...zone, hour: "numeric", minute: "2-digit" });
// Some versions of the formatter put "at" or a narrow space before the time.
export const time = (at: number) =>
  moment
    .format(at)
    .replace(" at ", ", ")
    .replace(/[\u202f\u00a0]/g, " ");

function summaryText(chat: string, s: Summary, full: Fact[]) {
  const answers = new Map(full.map((row) => [row.message_id, row.value]));
  const lines = [
    s.name ? words("mail.summary.who", { name: s.name }) : words("mail.summary.who-none"),
    ...s.facts.map((f) => answers.get(f.message_id) ?? f.value),
  ];
  if (!s.facts.length) lines.push(words("mail.summary.empty"));
  const reach = [s.email, s.phone].filter(Boolean).join(", ");
  lines.push(reach ? words("mail.summary.reach", { address: reach }) : words("mail.summary.reach-none"));
  if (s.reply_by) lines.push(words("mail.summary.reply-by", { day: date.format(s.reply_by) }));
  lines.push(words("mail.summary.read", { chat }));
  return lines.join("\n");
}

export function compose(notice: Notice, chat?: Conversation, full: Fact[] = []): Mail | undefined {
  switch (notice.kind) {
    case "began":
      return {
        subject: words("mail.chat-began.subject"),
        text: words("mail.chat-began.body", { time: time(notice.at) }),
      };
    case "summary":
      if (!chat?.summary) return;
      return {
        subject: words("mail.summary.subject", { chat: chat.id }),
        text: summaryText(chat.id, chat.summary, full),
      };
    case "offline":
      return { subject: words("mail.offline.subject"), text: words("mail.offline.count") };
    case "back":
      return { subject: words("mail.back.subject"), text: words("mail.back.body") };
    default:
      return notice satisfies never;
  }
}
