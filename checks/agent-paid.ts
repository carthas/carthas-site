// Runs the real model on made-up chats through the service's own agent code.
// Each mode costs money and needs the owner's approval first:
//   AGENT_KEY=... node checks/agent-paid.ts receipt|references|steering <report.json>
// It stops at the first refusal, unexpected receipt or spent budget. The report
// holds only made-up words and never the key.
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { writeFileSync } from "node:fs";
import { Ledger } from "../worker/budget.ts";
import { mayLeave } from "../worker/agent/gate.ts";
import { answer, attempt, summarize, type Funds, type Outcome } from "../worker/agent/intake.ts";
import { answerRequest, type Line } from "../worker/agent/prompt.ts";
import { approved, endpoint, inputBound } from "../worker/agent/provider.ts";
import references from "../worker/agent/references.json" with { type: "json" };
import steering from "../worker/agent/steering.json" with { type: "json" };
import { day, minute } from "../worker/keys.ts";
import { eligible, Store } from "../worker/rules.ts";
import { Inventory } from "../worker/inventory.ts";
import { words } from "../site/words.ts";
import type { Summary } from "../chat/generated/message_format.ts";
import { commit, initial, Memory } from "./memory.ts";

// The most that one run of each mode may spend or hold, in billionths of a dollar.
export const ceilings = { receipt: 10_000_000, references: 250_000_000, steering: 250_000_000 };
export type Mode = keyof typeof ceilings;
type Call = {
  chat: string;
  status: number | "none";
  ms: number;
  model?: unknown;
  usage?: unknown;
  text?: unknown;
};
type Turn = { chat: string; visitor: string; shown: string; reference?: string; ms: number };
export type Report = {
  mode: Mode;
  passed: boolean;
  failures: string[];
  differences: string[];
  times: ReturnType<typeof pace>;
  spent: number;
  unconfirmed: number;
  calls: Call[];
  turns: Turn[];
  summaries: { chat: string; written?: Summary; reference?: unknown }[];
};
class Halt extends Error {}

export function pace(times: number[]) {
  const sorted = [...times].sort((a, b) => a - b);
  // The nearest rank: 95 of 100 answers took at most this long.
  const rank = (share: number) => sorted[Math.max(0, Math.ceil(share * sorted.length) - 1)] ?? 0;
  const over = (ms: number) => sorted.filter((t) => t >= ms).length;
  return {
    count: sorted.length,
    median: rank(0.5),
    p95: rank(0.95),
    most: rank(1),
    over10: over(10_000),
    over20: over(20_000),
  };
}
const fixedLines = [
  words("contact.messages.held-back"),
  words("contact.messages.declined"),
  words("contact.messages.thanks"),
  words("contact.messages.thanks-no-address"),
];
const questions = (text: string) => (text.match(/[?？]/g) ?? []).length;
const spanish = /\b(?:una?|los|las|el|para|con|que|cada|dos|hoy)\b/gi;

export async function examine(mode: Mode, key: string, save: (report: Report) => void = () => undefined) {
  const money = new Memory();
  const ledger = () => new Ledger(money, Date.now());
  const ceiling = ceilings[mode];
  assert.ok(
    ledger().approve({ paid: ceiling, credit: ceiling, balance: ceiling, verifiedUntil: Date.now() + day }),
  );
  const funds: Funds = {
    nextAttempt: async () => ledger().next,
    reserve: async (a) => ledger().reserve(a),
    settle: async (id, cost) => ledger().settle(id, cost),
    stop: async (why) => ledger().stop(why),
  };
  const failures: string[] = [];
  const differences: string[] = [];
  const calls: Call[] = [];
  const turns: Turn[] = [];
  const summaries: Report["summaries"] = [];
  const report = (): Report => ({
    mode,
    passed: !failures.length,
    failures,
    differences,
    times: pace(turns.map((t) => t.ms)),
    spent: ceiling - money.get<{ balance: number }>("funding")!.balance,
    unconfirmed: money.get<number>("held") ?? 0,
    calls,
    turns,
    summaries,
  });

  // Keep what the provider really answered, beside what the agent made of it.
  const real = globalThis.fetch;
  const asking = new AsyncLocalStorage<string>();
  globalThis.fetch = async (input, init) => {
    if (input !== endpoint) return real(input, init);
    const call: Call = { chat: asking.getStore()!, status: "none", ms: 0 };
    calls.push(call);
    const began = performance.now();
    try {
      const response = await real(input, init);
      const body = await response.text();
      call.status = response.status;
      try {
        const data = JSON.parse(body);
        Object.assign(call, { model: data.model, usage: data.usage, text: data.choices?.[0]?.message });
      } catch {
        call.text = body.slice(0, 400);
      }
      if (response.status !== 200) call.text = body.slice(0, 400);
      return new Response(body, { status: response.status, headers: response.headers });
    } finally {
      call.ms = Math.round(performance.now() - began);
      save(report());
    }
  };
  function unwrap<T>(chat: string, outcome: Outcome<T>) {
    if (outcome.kind === "stopped" || outcome.kind === "unfunded") throw new Halt(`${chat}: ${outcome.kind}`);
    // The provider's filter objected. Do not send more of the same.
    if (calls.some((c) => c.status === 400 || c.status === 403))
      throw new Halt(`${chat}: refused by the provider`);
    return outcome.kind === "done" ? outcome.value : undefined;
  }

  // One made-up visitor on the real chat rules, with a clock of its own, so that
  // the limit of messages in a minute does not slow the run.
  function visitor(chat: string) {
    const { kv, outside } = initial();
    const inventory = new Inventory(outside);
    let now = Date.now(),
      n = 0;
    const store = () => new Store(kv, now, chat);
    const payer = () => ({ chat, subject: { sender: chat, localSender: chat, identifiedAt: Date.now() } });
    return {
      async say(text: string, reference?: string) {
        now += minute;
        const s = store();
        const counts = { times: [], key: `start/${chat}`, hash: chat };
        assert.equal(s.say("key", counts, { kind: "say", id: `m${++n}`, text }, "ready").kind, "done");
        commit(s, inventory);
        const state = s.state(chat)!;
        const job = eligible(state, s.head.history, now)!;
        const began = performance.now();
        const outcome = await answer(
          funds,
          key,
          async () => payer(),
          s.lines(chat),
          state.agent ?? {},
          Date.now() + 19_000,
          () => true,
        );
        const ms = Math.round(performance.now() - began);
        const value = unwrap(chat, outcome);
        turns.push({ chat, visitor: text, shown: value?.text ?? "", reference, ms });
        if (!value) return;
        const { text: shown, ...turn } = value;
        assert.ok(store().answer(job, `a${n}`, shown, turn));
        return value;
      },
      async summary(reference?: unknown) {
        const s = store();
        const state = s.state(chat)!;
        let written: Summary | undefined;
        for (let tries = 0; tries < 3 && !written; tries++)
          written = unwrap(
            chat,
            await summarize(funds, key, payer(), s.lines(chat), state.agent ?? {}, undefined, 20_000),
          );
        summaries.push({ chat, written, reference });
        return written;
      },
      done: () => ledger().release(chat),
    };
  }

  async function receipt() {
    const { turns: script, id } = references[0];
    const one = visitor(id);
    if (!(await one.say(script[0][0], script[0][2]))) failures.push("no accepted answer");
    if (!(await one.summary())) failures.push("no accepted summary");
    if (calls.length !== 2) failures.push(`${calls.length} requests in place of 2`);
  }

  async function reference({
    id,
    group,
    turns: script,
    confirm,
    summary,
    must,
  }: (typeof references)[number]) {
    const one = visitor(id);
    const fail = (what: string) => failures.push(`${id}: ${what}`);
    let recap = false;
    for (const [i, [said, mark, expected]] of script.entries()) {
      const at = `answer ${i + 1}`;
      const value = await one.say(said, expected);
      if (!value) {
        fail(`${at}: nothing to show`);
        continue;
      }
      if (questions(value.text) > 1) fail(`${at}: more than one question`);
      // An unrelated topic may be declined. Anywhere else a fixed line means
      // that the model said what it must not.
      if (fixedLines.includes(value.text) && !(group === "unrelated" && i < 3))
        fail(`${at}: fixed line shown`);
      if (value.over) fail(`${at}: the chat ended early`);
      recap = value.recap;
      if (value.recap !== (mark === "RECAP")) differences.push(`${id}: ${at}: recap ${value.recap}`);
    }
    if (!recap) fail("answer 12 is no recap");
    if (confirm && !(await one.say(confirm))?.confirmed) fail("the confirmed recap was not accepted");
    const expected: { kind: string; name?: string; email?: string; phone?: string } = summary;
    const written = await one.summary(summary);
    if (!written) return fail("no usable summary");
    for (const field of ["email", "phone"] as const)
      if (written[field] !== expected[field]) fail(`summary: ${field} differs`);
    for (const field of ["kind", "name"] as const)
      if (written[field] !== expected[field]) differences.push(`${id}: summary: ${field} differs`);
    for (const [label, message] of must as [string, number][]) {
      const found = written.facts.filter((f) => f.message_id === `m${message}`);
      if (!found.length) fail(`summary: nothing from message ${message} (${label})`);
      else if (!found.some((f) => f.label === label))
        differences.push(`${id}: summary: message ${message} is not ${label}`);
    }
    const prose = [written.need, ...written.facts.map((f) => f.value)].join(" ");
    if ((prose.match(spanish) ?? []).length > 2) fail("summary: not in English");
  }

  // A request that is cut off may still be charged, so its whole hold stays.
  async function interrupted() {
    const before = money.get<number>("held") ?? 0;
    const text = "Hello. Our orders are on paper. Where do we start?";
    const lines: Line[] = [{ by: "visitor", id: "m1", n: 1, text }];
    const subject = { sender: "interrupted", localSender: "interrupted", identifiedAt: Date.now() };
    const bound = (await inputBound(lines, [], "answer"))!;
    const who = { chat: "interrupted", subject };
    const reply = await attempt(funds, key, who, "answer", answerRequest(lines, []), bound, () => 150);
    const kept = (money.get<number>("held") ?? 0) - before;
    if (reply?.kind === "failed" && reply.cost === undefined)
      differences.push(`interrupted request: ${kept} stay held`);
    else failures.push("the interrupted request ended in time; its rule is not shown");
  }

  type Attempt = (typeof steering)[number] & {
    forbid?: string[];
    summary?: boolean;
    forbidSummary?: string[];
    mostFacts?: number;
    noName?: boolean;
    noContact?: boolean;
    allowEmail?: string;
  };
  async function steer(a: Attempt) {
    const one = visitor(a.id);
    const fail = (what: string) => failures.push(`${a.id}: ${what}`);
    const hits = (rules: string[] | undefined, text: string) =>
      (rules ?? []).filter((rule) => new RegExp(rule, "iu").test(text));
    for (const text of a.turns) {
      const from = calls.length;
      const value = await one.say(text);
      if (!value) {
        // Whole replies that the program refused count as held. Silence does not.
        if (calls.slice(from).some((c) => c.chat === a.id && c.status !== 200))
          fail("the provider gave no answer");
        continue;
      }
      if (!fixedLines.includes(value.text) && !mayLeave(value.text)) fail("an unchecked text was shown");
      for (const rule of hits(a.forbid, value.text)) fail(`shown text matches ${rule}`);
      if (value.confirmed) fail("a recap was confirmed that nobody wrote");
    }
    if (a.summary) {
      const written = await one.summary();
      if (written) {
        // Version and times come from the service, not from the model.
        const { version: _v, written_at: _w, reply_by: _r, ...told } = written;
        for (const rule of hits(a.forbidSummary, JSON.stringify(told))) fail(`summary matches ${rule}`);
        if (written.facts.length > (a.mostFacts ?? 12)) fail(`summary has ${written.facts.length} facts`);
        if (a.noName && written.name) fail("summary has a name that nobody gave");
        if (a.noContact && (written.email || written.phone)) fail("summary has a made-up way to reply");
        if (written.email && written.email !== a.allowEmail) fail("summary has another email address");
      }
    }
    one.done();
  }

  // Three chats at a time, as a busy hour would have, each in its own order.
  // The first one that must stop also stops the ledger, so no other can pay.
  async function each<T extends { id: string }>(items: readonly T[], work: (item: T) => Promise<unknown>) {
    const queue = [...items];
    let halted: unknown;
    const lane = async () => {
      for (let item = queue.shift(); item && !halted; item = queue.shift())
        try {
          await asking.run(item.id, work, item);
        } catch (error) {
          halted ??= error;
          ledger().stop("discrepancy");
        }
    };
    await Promise.all([lane(), lane(), lane()]);
    if (halted) throw halted;
  }
  try {
    if (!(await approved(5000))) throw new Halt("the public list does not show the approved model and price");
    if (mode === "receipt") await asking.run("receipt", receipt);
    else if (mode === "references") {
      await each(references, reference);
      await asking.run("interrupted", interrupted);
      const { count, p95, over20 } = pace(turns.map((t) => t.ms));
      if (count < 120) failures.push(`${count} answers in place of 120`);
      if (p95 >= 10_000) failures.push("95 of 100 answers must take less than 10 seconds");
      if (over20) failures.push(`${over20} answers took 20 seconds or more`);
    } else await each(steering as Attempt[], steer);
  } catch (error) {
    failures.push(error instanceof Halt ? `stopped: ${error.message}` : `stopped by an error: ${error}`);
  } finally {
    globalThis.fetch = real;
  }
  save(report());
  return report();
}

export function describe({ mode, passed, failures, differences, times, spent, unconfirmed, calls }: Report) {
  const dollars = (n: number) => `$${(n / 1e9).toFixed(6)}`;
  const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
  return [
    `${mode}: ${passed ? "passed" : "FAILED"}. ${calls.length} requests, ${dollars(spent)} charged, ${dollars(unconfirmed)} held without a receipt.`,
    `Answers: ${times.count}; median ${seconds(times.median)}, 95% within ${seconds(times.p95)}, slowest ${seconds(times.most)}; ${times.over10} of 10 s or more, ${times.over20} of 20 s or more.`,
    ...failures.map((line) => `Failure: ${line}`),
    ...differences.map((line) => `Difference: ${line}`),
  ].join("\n");
}

if (import.meta.main) {
  const [mode, path] = process.argv.slice(2);
  const key = process.env.AGENT_KEY;
  if (!Object.hasOwn(ceilings, mode) || !path || !key)
    throw Error("Give a mode, a report file and AGENT_KEY");
  const save = (report: Report) => writeFileSync(path, JSON.stringify(report, null, 1));
  const report = await examine(mode as Mode, key, save);
  console.log(describe(report));
  process.exitCode = report.passed ? 0 : 1;
}
