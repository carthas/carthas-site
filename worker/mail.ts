import type { Conversation, Label, Summary } from "../chat/generated/message_format.ts";
import { words } from "../site/words.ts";

export type Mail = { subject: string; text: string };
// The form part owns the address and Cloudflare's mail binding behind this.
export interface OwnerMail {
  send(mail: Mail): Promise<void>;
}
export type Closed = "count" | "spending" | "trouble" | "stopped";
// A row names what to say, never the visitor's words. The text is made at the
// moment of sending, so a deleted summary cannot leave with a delayed mail.
export type Notice =
  | { kind: "began"; at: number }
  | { kind: "summary" | "missing"; chat: string }
  | { kind: "offline"; cause: Closed; until?: number }
  | { kind: "back" };

const zone = { timeZone: "America/Los_Angeles", weekday: "long", month: "long", day: "numeric" } as const;
const date = new Intl.DateTimeFormat("en-US", zone);
const moment = new Intl.DateTimeFormat("en-US", { ...zone, hour: "numeric", minute: "2-digit" });
// Some versions of the formatter put "at" or a narrow space before the time.
export const time = (at: number) =>
  moment
    .format(at)
    .replace(" at ", ", ")
    .replace(/[\u202f\u00a0]/g, " ");
const label = (name: Label) => words(`mail.summary.label.${name}`);

function summaryText(chat: string, s: Summary) {
  const kind = words(`mail.summary.kind.${s.kind}`);
  const lines = [
    s.name ? words("mail.summary.who", { name: s.name, kind }) : words("mail.summary.who-none", { kind }),
    words("mail.summary.need", { need: s.need }),
    ...s.facts.map(({ label: name, value }) =>
      words("mail.summary.fact", { label: label(name), fact: value }),
    ),
  ];
  if (s.unknown.length)
    lines.push(
      words("mail.summary.unknown", {
        list: s.unknown.map((name) => label(name).toLowerCase()).join(", "),
      }),
    );
  const reach = [s.email, s.phone].filter(Boolean).join(", ");
  lines.push(reach ? words("mail.summary.reach", { address: reach }) : words("mail.summary.reach-none"));
  if (s.reply_by) lines.push(words("mail.summary.reply-by", { day: date.format(s.reply_by) }));
  lines.push(words("mail.summary.read", { chat }));
  return lines.join("\n");
}

export function compose(notice: Notice, chat?: Conversation): Mail | undefined {
  switch (notice.kind) {
    case "began":
      return {
        subject: words("mail.chat-began.subject"),
        text: words("mail.chat-began.body", { time: time(notice.at) }),
      };
    case "summary":
    case "missing": {
      if (!chat || (notice.kind === "summary" && !chat.summary)) return;
      return {
        subject: words("mail.summary.subject", { chat: chat.id }),
        text:
          notice.kind === "summary"
            ? summaryText(chat.id, chat.summary!)
            : words("mail.summary.missing", { chat: chat.id }),
      };
    }
    case "offline":
      return {
        subject: words("mail.offline.subject"),
        text:
          notice.cause === "spending" && notice.until !== undefined
            ? words("mail.offline.spending", { day: date.format(notice.until) })
            : words(notice.cause === "spending" ? "mail.offline.stopped" : `mail.offline.${notice.cause}`),
      };
    case "back":
      return { subject: words("mail.back.subject"), text: words("mail.back.body") };
    default:
      return notice satisfies never;
  }
}
