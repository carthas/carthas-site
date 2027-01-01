import { fingerprint } from "../keys.ts";
import type { Attempt, Subject } from "../budget.ts";
import type { Summary } from "../../chat/generated/message_format.ts";
import { words } from "../../site/words.ts";
import { draft, mayLeave, parse, reachable, replyBy, sourced, type Mark } from "./gate.ts";
import {
  afterRecap,
  answerRequest,
  askContact,
  recapDue,
  summaryTurns,
  type Line,
  type Marks,
} from "./prompt.ts";
import { ask, fixed, inputBound, type Billed, type Refusal, type Reply } from "./provider.ts";

// The visitor's page waits 20 seconds from Send. One second is left for the
// way there and back.
export const patience = 19_000;
export const firstTry = 10_000;
const shortest = 1_000;
const recapAt = 12;

export interface Funds {
  nextAttempt(): Promise<number>;
  reserve(attempt: Attempt): Promise<boolean>;
  settle(id: number, confirmed: number | null): Promise<boolean>;
  cancel(id: number): Promise<boolean>;
  stop(why: Refusal): Promise<void>;
}
export type Payer = { chat: string; subject: Subject };
export type Answer = {
  text: string;
  mark: Mark;
  // Confirmed, and there is a way to reply: nothing is left to ask.
  over: boolean;
  person: boolean;
  billed?: Billed;
};
export type Memory = { marks?: Marks; recap?: number; confirmed?: number; billed?: Billed };
export type Outcome<T> =
  | { kind: "done"; value: T }
  // Delivered: the service did answer, but with nothing that can be shown.
  | { kind: "failed"; delivered?: boolean }
  | { kind: "check" }
  | { kind: "stopped" }
  | { kind: "unfunded" }
  | { kind: "stale" };

// Two chats can read the same next number. Only one of them gets it, so the
// other asks again; a refusal while the number stands still is about money.
async function reserve(funds: Funds, attempt: Omit<Attempt, "id">) {
  for (;;) {
    const id = await funds.nextAttempt();
    if (await funds.reserve({ ...attempt, id })) return id;
    if ((await funds.nextAttempt()) === id) return;
  }
}

// One reservation, one request, at most one settlement. The chat can be joined,
// changed or deleted while its money is reserved, so the last look at it comes
// after that, with nothing to wait for before the request.
export async function attempt(
  funds: Funds,
  key: string,
  { chat, subject }: Payer,
  purpose: Attempt["kind"],
  messages: ReturnType<typeof answerRequest>,
  bound: number,
  limit: () => number,
  current: () => boolean,
): Promise<Reply | { kind: "stale" } | undefined> {
  // Give Go one opaque session per chat without forwarding its internal id.
  // Finish the digest before the final cancellation check.
  const session = await fingerprint(`go:${chat}`);
  const id = await reserve(funds, { ...subject, chat, kind: purpose });
  if (id === undefined) return;
  if (!current()) {
    await funds.cancel(id);
    return { kind: "stale" };
  }
  const reply = await ask(key, session, purpose === "start" ? "answer" : purpose, messages, bound, limit());
  if (reply.cost !== undefined && !(await funds.settle(id, reply.cost)))
    return { kind: "stop", why: "discrepancy" };
  if (reply.kind === "stop") await funds.stop(reply.why);
  return reply;
}

const declined: Answer = {
  mark: "DECLINE",
  text: words("contact.messages.declined"),
  over: false,
  person: false,
};
function decide(raw: string, lines: Line[], memory: Memory): Answer | "missing-recap" | undefined {
  const reply = parse(raw);
  if (!reply) return;
  const { mark, text } = reply;
  if (mark === "DECLINE") return declined;
  if (mark === "CONFIRMED") {
    const last = lines.filter((item) => item.by === "ai-agent").at(-1)?.n;
    if (last === undefined || (last !== memory.recap && last !== memory.confirmed)) return "missing-recap";
    const over = reachable(lines);
    const thanks = over ? "contact.messages.thanks" : "contact.messages.thanks-no-address";
    return { mark, person: false, over, text: words(thanks) };
  }
  const person = mark === "PERSON";
  if (!mayLeave(text, mark === "RECAP" ? lines : []) || !sourced(text, lines))
    return { mark: "ASK", person, over: false, text: words("contact.messages.held-back") };
  return { mark, person, over: false, text };
}

export async function answer(
  funds: Funds,
  key: string,
  payer: () => Promise<Payer | undefined>,
  lines: Line[],
  memory: Memory,
  deadline: number,
  current: () => boolean,
): Promise<Outcome<Answer>> {
  const since = lines.filter((item) => item.by === "ai-agent" && item.n > (memory.confirmed ?? 0));
  let note =
    since.length < recapAt - 1 ? undefined : since.at(-1)?.n === memory.recap ? afterRecap : recapDue;
  let delivered = false;
  for (const most of [firstTry, patience]) {
    const notes = note ? [note] : [];
    if (note === recapDue && !reachable(lines)) notes.push(askContact);
    const bound = await inputBound(lines, notes, "answer", memory.billed);
    if (bound === undefined) return { kind: "unfunded" };
    const messages = answerRequest(lines, notes, memory.marks);
    const left = () => Math.min(most, deadline - Date.now());
    if (left() < shortest) break;
    if (!current()) return { kind: "stale" };
    const who = await payer();
    if (!who) return { kind: "unfunded" };
    const limit = () => Math.max(1, left());
    const reply = await attempt(funds, key, who, "answer", messages, bound, limit, current);
    if (!reply) return { kind: "unfunded" };
    if (reply.kind === "stale" || reply.kind === "check") return reply;
    if (reply.kind === "stop") return { kind: "stopped" };
    if (reply.kind === "declined") return { kind: "done", value: declined };
    delivered ||= reply.cost !== undefined || (reply.kind === "failed" && !!reply.delivered);
    if (reply.kind === "text") {
      const value = decide(reply.text, lines, memory);
      if (value === "missing-recap") {
        note = recapDue;
        continue;
      }
      const billed = { print: fixed.print, through: lines.at(-1)!.n, tokens: reply.input };
      if (value) return { kind: "done", value: { ...value, billed } };
    } else if (!reply.again) break;
  }
  return { kind: "failed", delivered };
}

export async function summarize(
  funds: Funds,
  key: string,
  payer: Payer,
  lines: Line[],
  memory: Memory,
  prior: Summary | undefined,
  limit: number,
  current: () => boolean,
): Promise<Outcome<Summary>> {
  const bound = await inputBound(lines, [], "summary", memory.billed);
  if (bound === undefined) return { kind: "unfunded" };
  const turns = summaryTurns(lines, memory.marks);
  const reply = await attempt(funds, key, payer, "summary", turns, bound, () => limit, current);
  if (!reply) return { kind: "unfunded" };
  if (reply.kind === "stale" || reply.kind === "check") return reply;
  if (reply.kind === "stop") return { kind: "stopped" };
  const written = reply.kind === "text" ? draft(reply.text, lines) : undefined;
  if (!written) return { kind: "failed" };
  const now = Date.now();
  const value: Summary = { ...written, version: (prior?.version ?? 0) + 1, written_at: now };
  // A later version keeps the day that the first one promised.
  if (written.email || written.phone) value.reply_by = prior?.reply_by ?? replyBy(now);
  return { kind: "done", value };
}

const synthetic: Line[] = [
  { by: "visitor", id: "probe", n: 1, text: "Hello. We type every order twice. Can you help?" },
];
// One budget for the probes of each day. A provider that stays down uses up
// that day's tries without a receipt; the next day must be able to try again.
export const probeBudget = (now: number) => `probe/${new Date(now).toISOString().slice(0, 10)}`;
// A made-up question under its own budget. It never carries a visitor's words.
export async function probe(funds: Funds, key: string, chat: string): Promise<Outcome<true>> {
  const bound = await inputBound(synthetic, [], "answer");
  if (bound === undefined) return { kind: "unfunded" };
  const subject = { sender: chat, localSender: chat, identifiedAt: Date.now() };
  const reply = await attempt(
    funds,
    key,
    { chat, subject },
    "probe",
    answerRequest(synthetic, []),
    bound,
    () => firstTry,
    () => true,
  );
  if (!reply) return { kind: "unfunded" };
  if (reply.kind === "stop") return { kind: "stopped" };
  return reply.kind === "text" && parse(reply.text) ? { kind: "done", value: true } : { kind: "failed" };
}
