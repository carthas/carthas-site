import { fingerprint } from "../keys.ts";
import type { Attempt, Subject } from "../budget.ts";
import type { Summary } from "../../chat/generated/message_format.ts";
import { draft, replyBy } from "./gate.ts";
import { identity, sources, type Line, type Memory } from "./guide.ts";
import { summaryTurns } from "./prompt.ts";
import { ask, inputBound, type Refusal, type Reply } from "./provider.ts";

export interface Funds {
  nextAttempt(): Promise<number>;
  reserve(attempt: Attempt): Promise<boolean>;
  settle(id: number, confirmed: number | null): Promise<boolean>;
  cancel(id: number): Promise<boolean>;
  stop(why: Refusal): Promise<void>;
}
export type Payer = { chat: string; subject: Subject };
export type Outcome<T> =
  | { kind: "done"; value: T }
  // A delivered but unusable result counts once per sender, not once per attempt.
  | { kind: "failed"; delivered?: boolean; retry?: false }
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
  messages: ReturnType<typeof summaryTurns>,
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
  const reply = await ask(key, session, purpose, messages, bound, limit());
  if (reply.cost !== undefined && !(await funds.settle(id, reply.cost))) {
    await funds.stop("discrepancy");
    return { kind: "stop", why: "discrepancy" };
  }
  if (reply.kind === "stop") await funds.stop(reply.why);
  return reply;
}

export async function summarize(
  funds: Funds,
  key: string,
  payer: Payer,
  lines: Line[],
  memory: Memory | undefined,
  prior: Summary | undefined,
  limit: number,
  current: () => boolean,
): Promise<Outcome<Summary>> {
  const selected = sources(lines, memory);
  const turns = summaryTurns(selected);
  const bound = inputBound(turns);
  if (bound === undefined) return { kind: "unfunded" };
  const reply = await attempt(funds, key, payer, "summary", turns, bound, () => limit, current);
  if (!reply) return { kind: "unfunded" };
  if (reply.kind === "stale" || reply.kind === "check") return reply;
  if (reply.kind === "stop") return { kind: "stopped" };
  const written = reply.kind === "text" ? draft(reply.text, selected) : undefined;
  if (!written)
    return {
      kind: "failed",
      delivered: reply.kind !== "failed" || !!reply.delivered || reply.cost !== undefined,
      ...((reply.kind === "declined" || (reply.kind === "failed" && !reply.again)) && {
        retry: false as const,
      }),
    };
  const address = identity(lines, memory);
  if (!address.email && !address.phone) written.unknown.push("contact");
  const now = Date.now();
  const value: Summary = {
    ...written,
    ...address,
    kind: memory?.kind ?? "other",
    version: (prior?.version ?? 0) + 1,
    written_at: now,
  };
  // A later version keeps the day that the first one promised.
  if (value.email || value.phone) value.reply_by = prior?.reply_by ?? replyBy(now);
  return { kind: "done", value };
}

const synthetic: Line[] = [
  { by: "visitor", id: "probe", n: 1, text: "Hello. We type every order twice. Can you help?" },
];
// One budget for the probes of each day. A provider that stays down uses up
// that day's tries without a receipt; the next day must be able to try again.
export const probeBudget = (now: number) => `probe/${new Date(now).toISOString().slice(0, 10)}`;
// A made-up summary under its own budget. It never carries a visitor's words.
export async function probe(funds: Funds, key: string, chat: string): Promise<Outcome<true>> {
  const turns = summaryTurns(sources(synthetic));
  const bound = inputBound(turns);
  if (bound === undefined) return { kind: "unfunded" };
  const subject = { sender: chat, localSender: chat, identifiedAt: Date.now() };
  const reply = await attempt(
    funds,
    key,
    { chat, subject },
    "probe",
    turns,
    bound,
    () => 10000,
    () => true,
  );
  if (!reply) return { kind: "unfunded" };
  if (reply.kind === "stop") return { kind: "stopped" };
  return reply.kind === "text" && draft(reply.text, synthetic)
    ? { kind: "done", value: true }
    : { kind: "failed" };
}
