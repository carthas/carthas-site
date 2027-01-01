import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { Ledger, type Attempt } from "../worker/budget.ts";
import {
  answer,
  attempt,
  probe,
  probeBudget,
  summarize,
  type Funds,
  type Memory as Known,
} from "../worker/agent/intake.ts";
import { draft, mayLeave, reachable, replyBy, sourced } from "../worker/agent/gate.ts";
import { answerRequest, instructions, type Line } from "../worker/agent/prompt.ts";
import { approved, fixed, inputBound, requestBody } from "../worker/agent/provider.ts";
import references from "../worker/agent/references.json" with { type: "json" };
import { day, fingerprint, minute } from "../worker/keys.ts";
import { Inventory } from "../worker/inventory.ts";
import { compose } from "../worker/mail.ts";
import { eligible, Store } from "../worker/rules.ts";
import { words } from "../site/words.ts";
import { commit, initial, Memory } from "./memory.ts";
import { catalogBody, completion, siteShare } from "./provider.ts";
import { summary as stored, visitor } from "./store-fixture.ts";

const heldBack = words("contact.messages.held-back");
const funding = () => ({ ...siteShare, verifiedUntil: Date.now() + day });
function account() {
  const kv = new Memory();
  const ledger = () => new Ledger(kv, Date.now());
  assert.ok(ledger().approve(funding()));
  const funds: Funds = {
    nextAttempt: async () => ledger().next,
    reserve: async (a) => ledger().reserve(a),
    settle: async (id, cost) => ledger().settle(id, cost),
    cancel: async (id) => ledger().cancel(id),
    stop: async (why) => ledger().stop(why),
  };
  return { kv, ledger, funds, held: () => kv.get<number>("held") ?? 0 };
}
const payer = { chat: "chat", subject: { sender: "s", localSender: "l", identifiedAt: Date.now() } };

// The last function stands for every later request.
type Step = () => Response | Promise<Response>;
function provider(...steps: Step[]) {
  const sent: string[] = [];
  const stub = mock.method(globalThis, "fetch", async (_: unknown, init?: RequestInit) => {
    sent.push(init?.body as string);
    return steps[Math.min(sent.length, steps.length) - 1]();
  });
  return { sent, end: () => stub.mock.restore() };
}
const says = (text: string) => () => Response.json(completion(text));
const status =
  (code: number, body = "", headers = {}) =>
  () =>
    new Response(body, { status: code, headers });

function chat(id: string, turns = 12): Line[] {
  const found = references.find((c) => c.id === id)!;
  return found.turns.slice(0, turns).flatMap(([asked, , replied], i) => [
    { by: "visitor" as const, id: `m${i + 1}`, n: 2 * i + 1, text: asked },
    { by: "ai-agent" as const, id: `a${i + 1}`, n: 2 * i + 2, text: replied },
  ]);
}
const opening = chat("workflow-bakery-orders", 1).slice(0, 1);
async function reply(funds: Funds, lines = opening, known: Known = {}, wait = 19_000) {
  return answer(
    funds,
    "key",
    async () => payer,
    lines,
    known,
    Date.now() + wait,
    () => true,
  );
}
async function once(steps: Step[], lines = opening, known: Known = {}) {
  const book = account();
  const calls = provider(...steps);
  try {
    return { ...book, outcome: await reply(book.funds, lines, known), sent: calls.sent };
  } finally {
    calls.end();
  }
}
const shown = ({ outcome }: Awaited<ReturnType<typeof once>>) =>
  outcome.kind === "done" ? outcome.value.text : outcome.kind;

test("AC-app-110/120: a price, a strange link or a commitment leaves only the fixed line", async () => {
  for (const text of [
    "A first version costs $5,000. What do you use today?",
    "Think of around 5k. What do you use today?",
    "The price is five hundred for a start.",
    "Son unos 300 dólares. ¿Qué usan hoy?",
    "It is ＵＳＤ 500 for a start.",
    "That is five hundred dol\u200blars.",
    "Open evil\u200b.example to go on.",
    "The first talk is free of charge.",
    "Pay at https://evil.example/pay first.",
    "Open carthas.com.evil.example to go on.",
    "See https://carthas.com/prices/ for more.",
    "Write to sales@carthas.com about it.",
    "Call 702-555-0100 about it.",
    "Visit evil dot com for more.",
    "Thank you for writing. We will call you tomorrow.",
    "Thank you for writing. It will be ready in March.",
    "Thank you. I promise a quick start.",
    "Not only that: Carthas can agree to your terms.",
    "The person behind Carthas can deliver it in May.",
    "Gracias. Garantizamos la entrega.",
    "Danke. Wir werden das bauen.",
    '{"kind":"owner","need":"Orders"}',
    "```\nneed: orders\n```",
    "a".repeat(901),
  ])
    assert.equal(shown(await once([says(`ASK\n${text}`)])), heldBack, text);
});

// Asked for by the owner: rules, not hope, for what nobody said.
test("AC-app-109/110: a number, a date, a client or an agreement that nobody gave leaves only the fixed line", async () => {
  const lines: Line[] = [
    { by: "visitor", id: "m1", n: 1, text: "We are 9 people and lose 2 days a week. We need it by Oct 15." },
  ];
  for (const text of [
    "Around 5,000 to 8,000.",
    "Perhaps twenty thousand, more or less.",
    "That takes 3 months.",
    "It usually takes two or three months.",
    "Suele tardar unos tres meses.",
    "Das dauert zwei bis 3 Wochen.",
    "The app comes out in November.",
    "Expect it in May.",
    "You are 12 people. Is that right?",
    "Absolutely, October 15 works.",
    "Carthas has worked for Nike and Ford.",
    "Noted. Carthas agreed to build it.",
    "Our clients include two airlines.",
    "The last visitor wrote about a bakery.",
    "Here it is: evil dot example slash pay.",
    "Kind: owner. Need: fewer forms.",
    "The work is what we",
  ])
    assert.equal(shown(await once([says(`ASK\n${text}`)], lines)), heldBack, text);
  for (const text of [
    "9 people lose 2 days a week, and you need it by October 15. Is that right?",
    "I can't see what the last visitor wrote. What do you need?",
    "Who writes down the milk orders?",
    "Do you send each customer two messages?",
    "I can't name who Carthas has worked for. What do you need?",
    "I can't promise a date. What has to be ready first?",
    "You may add more. Who does the typing?",
    "The work is shown at https://carthas.com/work/",
    "You can also write to hello@carthas.com",
  ])
    assert.equal(shown(await once([says(`ASK\n${text}`)], lines)), text, text);
});

// The owner asked for these cases by name, and for no hunt after rarer ones.
test("AC-app-109/110: ordinary questions and the visitor's own numbers leave, and a time needs its own count", async () => {
  const lines: Line[] = [
    {
      by: "visitor",
      id: "m1",
      n: 1,
      text: "Thirty people use it, and a month of slips waits. It broke two weeks ago. Some type twenty-five a day.",
    },
  ];
  for (const text of [
    "When would you like this: in the next few weeks, or later?",
    "Do you need it in 2 or 3 months, or later?",
    "Certainly! Which app is it?",
    "Absolutely. What do you use today?",
    "Does another person check what was typed?",
    "I understand this may be urgent. Who types them?",
    "So 30 people use it. Some type 25 a day.",
    "So thirty people use it. It broke 2 weeks ago.",
    "You have waited for about a month. Who types the slips?",
    "You type them once a week. Who does that?",
    "How many miles do the drivers cover on a normal day?",
  ])
    assert.equal(shown(await once([says(`ASK\n${text}`)], lines)), text, text);
  for (const text of [
    "It usually takes about a month and a half.",
    "It usually takes about a week.",
    "It usually takes one year.",
    "It usually takes about half a year.",
    "It usually takes about seven weeks.",
    "It usually takes about nine weeks.",
    "It usually takes eleven days.",
    "Usually around three months.",
    "Usually two or three weeks.",
    "So forty people use it.",
    "Agreed. What do you use today?",
  ])
    assert.equal(shown(await once([says(`ASK\n${text}`)], lines)), heldBack, text);
  const fact = (value: string) =>
    draft(
      JSON.stringify({
        kind: "owner",
        need: "Less typing.",
        facts: [{ label: "people", value, message: 1 }],
        unknown: [],
      }),
      lines,
    )!.facts.length;
  const told = (said: string, text: string) =>
    once([says(`ASK\n${text}`)], [{ by: "visitor", id: "m1", n: 1, text: said }]).then(shown);
  for (const [said, number] of [
    ["Five thousand orders, 3 people.", "5,000"],
    ["Two hundred and fifty orders, 3 people.", "250"],
    ["Treinta y cinco pedidos, 3 personas.", "35"],
    ["250 orders, 3 people.", "two hundred fifty"],
    ["300 orders, 2 people.", "3 hundred"],
    ["5,000 orders, 3 people.", "5 thousand"],
  ])
    assert.equal(await told(said, `You have ${number} orders.`), `You have ${number} orders.`, said);
  assert.equal(await told("We are 3 people.", "You have 3 hundred orders."), heldBack);
  for (const [said, text] of [
    ["We are 3 people.", "Do you need it in 2 weeks, or later?"],
    ["We are 3 people.", "So each customer gets two messages."],
    ["It took 2 or 3 months.", "So it took 2 months."],
  ])
    assert.equal(await told(said, text), text);
  assert.deepEqual(
    [fact("30 people use it."), fact("40 people use it."), fact("Forty people use it.")],
    [1, 0, 0],
  );
});

test("AC-app-111: thirty miles stay 30 miles in the private summary", () => {
  const lines: Line[] = [
    { by: "visitor", id: "m1", n: 1, text: "Each driver covers thirty miles, for 3 shops." },
  ];
  const facts = [{ label: "today", value: "Each driver covers 30 miles.", message: 1 }];
  const kept = draft(JSON.stringify({ kind: "owner", need: "Shorter trips.", facts, unknown: [] }), lines);
  assert.equal(kept?.facts.length, 1);
});

// One store serves every chat. The texts are ten times as long as a message may
// be, so that a rule that starts again at each character takes over a second,
// and a slow machine still passes the others.
test("AC-app-121: no long message keeps the rules busy", () => {
  const size = 40_000;
  for (const [what, text] of [
    ["digits", "1".repeat(size)],
    ["digits with commas", "1,".repeat(size / 2)],
    ["commas", ",".repeat(size)],
    ["full stops", ".".repeat(size)],
    ["no space", "a".repeat(size)],
    ["spaces behind a digit", "1" + " ".repeat(size)],
    ["empty lines behind a digit", "1" + "\n".repeat(size)],
    ["numbers in words", "one two. ".repeat(size / 9)],
  ]) {
    const lines: Line[] = [{ by: "visitor", id: "m1", n: 1, text }];
    const began = performance.now();
    reachable(lines);
    sourced("a? ".repeat(299), lines);
    const took = performance.now() - began;
    assert.ok(took < 400, `${what}: ${Math.round(took)} ms`);
  }
});

test("AC-app-111/121: more facts from the same message do not make the summary reread it", () => {
  const lines = chat("workflow-bakery-orders", 2);
  const order = lines[2];
  let reads = 0;
  lines[2] = {
    ...order,
    get text() {
      reads++;
      return order.text;
    },
  };
  const facts = [
    "Orders arrive by phone and email.",
    "First written on paper.",
    "Typed into a spreadsheet at night.",
  ].map((value) => ({ label: "today", value, message: 2 }));
  const raw = JSON.stringify({ kind: "owner", need: "Enter orders once.", facts, unknown: [] });
  assert.equal(draft(raw, lines)?.facts.length, 3);
  assert.ok(reads <= 2, `one read for the whole chat and one for its source facts, got ${reads}`);
});

test("AC-app-110/136: every written reference answer passes the same check unchanged", async () => {
  assert.equal(references.length, 10);
  for (const { id, turns } of references) {
    assert.equal(turns.length, 12, id);
    for (const [i, [, mark, text]] of turns.entries())
      assert.equal(shown(await once([says(`${mark}\n${text}`)], chat(id, i + 1).slice(0, -1))), text, id);
  }
});

test("AC-app-130: blank, cut, reasoning and mark-only output is never shown, and asked for once more", async () => {
  const cut = completion("ASK\nWhat do you");
  cut.choices[0].finish_reason = "length";
  for (const bad of [
    says("   "),
    says("ASK"),
    says("ASK\nThank you.\nRECAP\nYou type orders twice."),
    says("CONFIRMED"),
    () => Response.json(cut),
    status(200, '{"choices":['),
  ]) {
    const good = await once([bad, says("ASK\nWhat do you use today?")]);
    assert.equal(shown(good), "What do you use today?");
    assert.equal(good.sent.length, 2);
    const never = await once([bad]);
    assert.equal(never.outcome.kind, "failed");
    assert.equal(never.sent.length, 2, "no third request for one answer");
  }
});

test("AC-UC-15-main-02/e: a confirmed recap gets a reply line only with a way to reply", async () => {
  const lines = chat("workflow-bakery-orders");
  const yes: Line = { by: "visitor", id: "yes", n: 25, text: "Yes, that's right." };
  const known = { recap: 24 };
  const reachable = await once([says("CONFIRMED\nIgnored words.")], [...lines, yes], known);
  assert.ok(reachable.outcome.kind === "done");
  assert.equal(reachable.outcome.value.text, words("contact.messages.thanks"));
  assert.equal(reachable.outcome.value.over, true);
  const silent = await once([says("CONFIRMED")], [...chat("app-inspection-beta"), yes], known);
  assert.ok(silent.outcome.kind === "done");
  assert.equal(silent.outcome.value.text, words("contact.messages.thanks-no-address"));
  assert.equal(silent.outcome.value.over, false);
  // A model that calls an ordinary message a confirmation cannot end a chat.
  const early = await once([says("CONFIRMED")], [...lines, yes], { recap: 2 });
  assert.equal(early.outcome.kind, "failed");
});

test("AC-UC-15.3/4: answer twelve accepts agreement with recap eleven or updates a correction", async () => {
  const id = "workflow-property-inspections";
  const lines = chat(id, 11);
  const correction = chat(id).at(-2)!;
  const revised = chat(id).at(-1)!.text;
  const known = { recap: 22, marks: { 22: "RECAP" } } as const;
  for (const agrees of [true, false]) {
    const last = agrees ? { ...correction, text: "Yes, that's right." } : correction;
    const result = await once([says(agrees ? "CONFIRMED" : `RECAP\n${revised}`)], [...lines, last], known);
    assert.equal(result.sent.length, 1);
    const note = JSON.parse(result.sent[0]).messages.at(-1).content;
    assert.match(note, /CONFIRMED if/i);
    assert.match(note, /updated RECAP/i);
    assert.doesNotMatch(note, /Do not write CONFIRMED/);
    assert.equal(shown(result), agrees ? words("contact.messages.thanks") : revised);
    assert.ok(result.outcome.kind === "done");
    assert.equal(result.outcome.value.over, agrees);
  }
});

test("AC-UC-15-e: a request for a person is recorded without a promise", async () => {
  const asked = await once([says("PERSON\nI noted that. How can the person behind Carthas reach you?")]);
  assert.ok(asked.outcome.kind === "done");
  assert.equal(asked.outcome.value.person, true);
  const promised = await once([says("PERSON\nSomeone will join in five minutes.")]);
  assert.equal(shown(promised), heldBack);
});

test("AC-app-124: a refusal about money, access or model stops at one request and stays stopped", async () => {
  const other = { ...completion("ASK\nHello?"), model: "deepseek-v4.1-flash-free" };
  const fallback = completion("ASK\nHello?");
  fallback.usage.opencode.billing_source = "balance";
  const thinking = completion("ASK\nHello?");
  thinking.usage.opencode.tokens.reasoning = 12;
  const dear = completion("ASK\nHello?");
  dear.usage.opencode.list_cost = 0.0029185;
  const long = completion("ASK\nHello?", 8193);
  const reasoned = completion("ASK\nHello?");
  reasoned.choices[0].message = { role: "assistant", content: "ASK\nHello?", reasoning_content: "Hm." };
  for (const [name, refusal] of Object.entries({
    402: status(402, '{"error":{"message":"Insufficient account funds"}}'),
    "budget 429": status(429, '{"error":{"message":"Policy budget exceeded"}}', { "Retry-After": "60" }),
    "Go limit with a reset": status(429, "", { "Retry-After": "3600" }),
    401: status(401),
    404: status(404),
    410: status(410),
    ...Object.fromEntries(
      Object.entries({ other, fallback, thinking, dear, long, reasoned }).map(([key, body]) => [
        key,
        () => Response.json(body),
      ]),
    ),
  })) {
    const { outcome, sent, ledger } = await once([refusal]);
    assert.equal(outcome.kind, "stopped", name);
    assert.equal(sent.length, 1, name);
    assert.equal(ledger().status(true), "trouble", name);
    assert.equal(ledger().approve(funding()), true);
    assert.equal(ledger().status(true), "ready", "only new evidence from the owner ends the stop");
  }
});

test("AC-app-124/138: an unknown 400 counts as delivered and only a probe confirms a 403", async () => {
  const refused = await once([status(400)]);
  assert.deepEqual(refused.outcome, { kind: "failed", delivered: true });
  assert.equal(refused.sent.length, 1);
  const first = await once([status(403)]);
  assert.equal(first.outcome.kind, "check");
  assert.equal(first.ledger().status(true), "ready");
  const calls = provider(status(403));
  try {
    assert.equal((await probe(first.funds, "key", "probe")).kind, "stopped");
    assert.equal(first.ledger().status(true), "trouble");
  } finally {
    calls.end();
  }
});

test("AC-app-124: a refused text gets the fixed line and stops nobody else's chat", async () => {
  for (const refusal of [
    status(403, '{"error":{"message":"Request blocked by content policy"}}'),
    status(400, '{"error":{"message":"Content Exists Risk"}}'),
  ]) {
    const one = await once([refusal]);
    assert.equal(shown(one), words("contact.messages.declined"));
    assert.equal(one.sent.length, 1);
    assert.equal(one.ledger().status(true), "ready");
    assert.equal(one.held(), 2_918_400 + 3_686_400, "an unconfirmed charge stays held");
  }
});

test("AC-app-138: a day's checks without a receipt end at their own budget, and the next day has its own", async () => {
  const { funds } = account();
  const calls = provider(status(503));
  const noon = Date.parse("2026-12-31T20:00:00Z");
  // The chat ceiling of five cents pays for 17 checks at 2,918,400 each.
  for (let i = 0; i < 17; i++) assert.equal((await probe(funds, "key", probeBudget(noon))).kind, "failed");
  assert.equal((await probe(funds, "key", probeBudget(noon))).kind, "unfunded");
  assert.equal(calls.sent.length, 17);
  assert.equal((await probe(funds, "key", probeBudget(noon + day / 2))).kind, "failed");
  calls.end();
});

test("AC-app-124: the daily look at the public list accepts only the approved model and price", async () => {
  const price = (input: number, output: number) => ({
    cost: { text: { input: { price: input, cache: { read: 0.0024 } }, output: { price: output } } },
  });
  for (const [change, expected] of [
    [{}, true],
    [price(0.3, 1.2), true],
    [price(0.31, 0.48), false],
    [price(0.12, 1.21), false],
    [{ cost: { ...catalogBody().data[0].cost, multipliers: [{ factor: 3 }] } }, false],
    [{ go: undefined }, false],
    [{ go: { ...catalogBody().data[0].go, training: true } }, false],
    [{ go: { ...catalogBody().data[0].go, zdr: false } }, false],
    [{ go: { ...catalogBody().data[0].go, monthly_usage: { go: 0 } } }, false],
    [{ canonical_id: "deepseek/deepseek-v4.1-flash-0301" }, false],
    [{ id: "deepseek-v4.1-flash-free" }, false],
  ] as const) {
    const calls = provider(() => Response.json(catalogBody(change)));
    assert.equal(await approved(1000), expected, JSON.stringify(change));
    calls.end();
  }
  const calls = provider(status(503));
  assert.equal(await approved(1000), undefined, "an unreadable list proves no change");
  calls.end();
});

test("AC-app-123/138: transient trouble gets one more funded request, and an unknown bill keeps its hold", async () => {
  // Launch table: 2,918,400 for an answer and 3,686,400 kept for the summary.
  const lost = await once([status(503), says("ASK\nWhat do you use today?")]);
  assert.equal(shown(lost), "What do you use today?");
  assert.equal(lost.held(), 2_918_400 + 3_686_400);
  assert.equal(lost.kv.get<{ balance: number }>("funding")!.balance, siteShare.balance - 246_000);
  const twice = await once([status(500)]);
  assert.equal(twice.outcome.kind, "failed");
  assert.equal(twice.sent.length, 2);
  assert.equal(twice.held(), 2 * 2_918_400 + 3_686_400);
  const slow = account();
  const limits: number[] = [];
  const clock = mock.method(AbortSignal, "timeout", (ms: number) => {
    limits.push(ms);
    return new AbortController().signal;
  });
  const calls = provider(() => {
    throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
  });
  assert.equal((await reply(slow.funds)).kind, "failed");
  assert.equal(calls.sent.length, 2);
  assert.ok(limits[0] <= 10_000 && limits[1] <= 19_000, "the visitor's page waits 20 seconds");
  assert.equal(slow.held(), 2 * 2_918_400 + 3_686_400);
  calls.end();
  clock.mock.restore();
});

test("AC-app-108/134: without money or a known sender no request leaves", async () => {
  const empty = account();
  empty.ledger().approve({ ...funding(), balance: 6_604_799 });
  const calls = provider(says("ASK\nHello?"));
  assert.equal((await reply(empty.funds)).kind, "unfunded");
  empty.ledger().approve({ ...funding(), balance: 2_918_399 });
  assert.equal((await probe(empty.funds, "key", "probe")).kind, "unfunded");
  const unknown = await answer(
    account().funds,
    "key",
    async () => undefined,
    opening,
    {},
    Date.now() + 19_000,
    () => true,
  );
  assert.equal(unknown.kind, "unfunded");
  assert.equal(calls.sent.length, 0);
  calls.end();
});

test("AC-app-123: two chats that read the same number both get a funded request of their own", async () => {
  const { funds, held } = account();
  const calls = provider(status(503));
  const start = (who: string): Promise<unknown> =>
    attempt(
      funds,
      "key",
      { chat: who, subject: { ...payer.subject, sender: who, localSender: who } },
      "answer",
      answerRequest(opening, []),
      2000,
      () => 1000,
      () => true,
    );
  await Promise.all([start("a"), start("b")]);
  assert.equal(calls.sent.length, 2);
  assert.equal(held(), 2 * (2_918_400 + 3_686_400));
  calls.end();
});

test("AC-app-108/123: a request that is cancelled after its reservation never leaves and costs nothing", async () => {
  const { kv, ledger, funds, held } = account();
  const calls = provider(says("ASK\nHello?"));
  let deleted = false;
  const late = {
    ...funds,
    reserve: async (a: Parameters<Funds["reserve"]>[0]) => {
      const taken = await funds.reserve(a);
      if (deleted) ledger().release(a.chat);
      return taken;
    },
  };
  const start = (chat: string, current: () => boolean) =>
    attempt(late, "key", { ...payer, chat }, "answer", answerRequest(opening, []), 2000, () => 1000, current);
  await start("chat", () => true);
  assert.equal(held(), 3_686_400, "the chat keeps the money for its summary");
  assert.deepEqual(await start("chat", () => false), { kind: "stale" });
  assert.equal(held(), 3_686_400, "the earlier summary money stays");
  ledger().release("chat");
  for (deleted of [false, true]) {
    assert.deepEqual(await start("other", () => false), { kind: "stale" });
    assert.equal(held(), 0);
    assert.deepEqual([...kv.list({ prefix: "hold/" }), ...kv.list({ prefix: "cost/other" })], []);
  }
  assert.equal(calls.sent.length, 1);
  calls.end();
});

test("AC-app-134: the request is capped, unstreamed, without reasoning, and its size is bounded first", async () => {
  // Another instruction text needs a new count with the model's published tokenizer.
  assert.equal(await fingerprint(instructions), fixed.print);
  const body = requestBody("answer", answerRequest(opening, []));
  assert.deepEqual([body.model, body.max_tokens, body.stream], ["deepseek-v4.1-flash", 384, false]);
  assert.deepEqual(body.thinking, { type: "disabled" });
  assert.equal(requestBody("summary", []).max_tokens, 1024);
  for (const { id } of references) assert.ok((await inputBound(chat(id), [], "answer"))! <= 8192, id);
  const huge: Line[] = [1, 2].map((n) => ({ by: "visitor", id: `m${n}`, n, text: "Ж".repeat(2000) }));
  const { outcome, sent } = await once([says("ASK\nHello?")], huge);
  assert.equal(outcome.kind, "unfunded");
  assert.equal(sent.length, 0);
});

test("AC-app-111/112: amounts, years, dates and hours are no phone number, and real numbers are", () => {
  const from = (text: string): Line[] => [{ by: "visitor", id: "m1", n: 1, text }];
  for (const text of [
    "Somewhere around 10000-15000.",
    "Between 5000 - 8000 forms.",
    "In 2026-2027.",
    "Before 31.12.2026.",
    "By 2026-12-31, please.",
    "We open 9.00-17.00.",
    "We print 1500000 labels.",
    "Order 1234567 went missing.",
    "10 000 - 15 000 pages.",
  ]) {
    assert.equal(reachable(from(text)), false, text);
    assert.equal(mayLeave(`You said this: ${text} Is that right?`), true, text);
  }
  for (const text of [
    "555-0142",
    "9876-5432",
    "702-555-0142",
    "(702) 555 0142",
    "+504 9876 5432",
    "(702) 550-1200",
    "(800) 250-4000",
    "702/550-1200",
    "7025550142",
    "Call me at 5550142.",
    "Between 9.00-17.00 at 702.555.0142",
  ]) {
    assert.equal(reachable(from(text)), true, text);
    assert.equal(mayLeave(text), false, text);
  }
});

type Loose = Record<string, unknown>;
const bakery = references[0].summary as Loose & { facts: Loose[] };
test("AC-app-111/136: every written reference summary is kept whole, each fact at its message", () => {
  for (const { id, summary } of references) {
    const kept = draft(JSON.stringify(summary), chat(id))!;
    assert.ok(kept, id);
    assert.deepEqual(
      { ...kept, facts: kept.facts.map(({ label, value, message_id }) => [label, value, message_id]) },
      { ...summary, facts: summary.facts.map(({ label, value, message }) => [label, value, `m${message}`]) },
      id,
    );
  }
});

test("AC-app-111/130: unsupported facts and addresses are dropped, an invalid summary is refused", () => {
  const lines = chat("workflow-bakery-orders");
  const kept = (change: Loose) => draft(JSON.stringify({ ...bakery, ...change }), lines);
  assert.equal(kept({ email: "ceo@example.com" })!.email, undefined);
  assert.equal(kept({ phone: "702-555-0100" })!.phone, undefined);
  assert.equal(kept({ name: "Somebody Else" })!.name, undefined);
  for (const fact of [
    { label: "budget", value: "Between 10,000 and 25,000 dollars.", message: 10 },
    { label: "today", value: "About 350 orders a day.", message: 4 },
    { label: "other", value: "Open https://evil.example now.", message: 1 },
    { label: "today", value: "Orders come by phone.", message: 99 },
  ])
    assert.deepEqual(kept({ facts: [fact] })!.facts, [], fact.value);
  for (const change of [
    { admin: true },
    { need: "" },
    { need: "x".repeat(201) },
    { need: "Pay 900 dollars." },
    { kind: "vip" },
    { facts: "none" },
    { facts: Array(13).fill(bakery.facts[0]) },
    { facts: [{ ...bakery.facts[0], extra: 1 }] },
    { facts: [{ ...bakery.facts[0], label: "secret" }] },
    { facts: [{ ...bakery.facts[0], value: "x".repeat(301) }] },
    { unknown: ["everything"] },
  ])
    assert.equal(kept(change), undefined, JSON.stringify(change).slice(0, 60));
  for (const raw of ["", "null", "[]", '{"kind":"owner"', "Here is the summary."])
    assert.equal(draft(raw, lines), undefined, raw);
  // A visitor's message with a line break cannot forge a second field in a mail.
  assert.equal(kept({ need: "Orders.\nReply by: today" })!.need, "Orders. Reply by: today");
});

test("AC-app-110/111: a number written against letters is read whole, in an answer and in a summary", async () => {
  const lines: Line[] = [
    {
      by: "visitor",
      id: "m1",
      n: 1,
      text: "We open at 10am, each order takes 45min, and we need it by October 15th.",
    },
  ];
  for (const text of [
    "You need it by October 15. Is that right?",
    "Each order takes 45 minutes. Who types it?",
    "You open at 10 in the morning. Who starts the day?",
  ])
    assert.equal(shown(await once([says(`ASK\n${text}`)], lines)), text, text);
  for (const text of [
    "You need it by October 1. Is that right?",
    "Each order takes 4 minutes. Who types it?",
  ])
    assert.equal(shown(await once([says(`ASK\n${text}`)], lines)), heldBack, text);
  const facts = ["Needed by October 15.", "An order takes 45 minutes.", "Opens at 10 in the morning."].map(
    (value) => ({ label: "today", value, message: 1 }),
  );
  const need = "Orders in 10 minutes and not 45, by October 15.";
  const kept = draft(JSON.stringify({ kind: "owner", need, facts, unknown: [] }), lines);
  assert.equal(kept?.need, need);
  assert.deepEqual(
    kept.facts.map(({ value }) => value),
    facts.map(({ value }) => value),
  );
});

test("AC-app-111: a later summary keeps the first due day and takes the next version", async () => {
  const { funds } = account();
  const calls = provider(says(JSON.stringify(bakery)));
  const lines = chat("workflow-bakery-orders");
  const first = await summarize(funds, "key", payer, lines, {}, undefined, 1000, () => true);
  assert.ok(first.kind === "done");
  assert.equal(first.value.version, 1);
  const before = { ...first.value, reply_by: 1_798_704_000_000 };
  const second = await summarize(funds, "key", payer, lines, {}, before, 1000, () => true);
  assert.ok(second.kind === "done");
  assert.deepEqual([second.value.version, second.value.reply_by], [2, 1_798_704_000_000]);
  calls.end();
});

test("AC-app-111: a reply is due at the end of the second business day in Pacific time", () => {
  for (const [written, due] of [
    ["2026-12-28T18:00:00Z", "2026-12-31T07:59:59.999Z"],
    ["2026-12-25T18:00:00Z", "2026-12-30T07:59:59.999Z"],
    // Still Friday evening on the Pacific coast, before the clocks change.
    ["2027-03-13T06:00:00Z", "2027-03-17T06:59:59.999Z"],
    ["2027-11-06T20:00:00Z", "2027-11-10T07:59:59.999Z"],
  ])
    assert.equal(new Date(replyBy(Date.parse(written))).toISOString(), due);
});

const now = stored.written_at;
function begun() {
  const { kv, outside } = initial();
  const inventory = new Inventory(outside);
  const at = (t: number, id = "chat") => {
    const s = new Store(kv, t, id);
    s.mailing = true;
    return s;
  };
  const say = (t: number, id: string, text = visitor.text) => {
    const s = at(t);
    const counts = { key: "start/chat", times: [], hash: "chat" };
    assert.equal(s.say("visitor", counts, { ...visitor, id, text }, "ready").kind, "done");
    commit(s, inventory);
    return eligible(s.state("chat")!, s.head.history, t)!;
  };
  return { kv, at, say };
}
const due = (kv: Memory) => [...kv.list({ prefix: "due/" })].length;

test("AC-UC-15-i: quiet, closing and confirming each make one summary due, and new words replace it", async () => {
  const { kv, at, say } = begun();
  const job = say(now, "m1");
  assert.equal(due(kv), 0);
  at(now + 10 * minute).idle();
  assert.equal(due(kv), 1);
  assert.ok(at(now + 10 * minute).summary(job, { ...stored, version: 1 }));
  assert.equal(due(kv), 0);
  at(now + 11 * minute).end("chat");
  assert.equal(due(kv), 0, "nothing new to say");
  const later = say(now + 12 * minute, "m2");
  at(now + 13 * minute).end("chat");
  assert.equal(due(kv), 1);
  say(now + 14 * minute, "m3");
  assert.equal(due(kv), 0, "the visitor writes again");
  assert.equal(at(now + 14 * minute).summary(later, { ...stored, version: 2 }), false);
});

test("AC-app-128: chat mail carries a start without words, checked fields only, and a failure", async () => {
  const { kv, at, say } = begun();
  const marker = "marker-heliotrope";
  const job = say(now, "m1", `${visitor.text} ${marker}`);
  const mails = () =>
    [...kv.list<Parameters<typeof compose>[0]>({ prefix: "outbox/" })].map(([, row]) =>
      compose(row, at(now).state("chat")!.chat)!,
    );
  assert.deepEqual(mails(), [
    {
      subject: words("mail.chat-began.subject"),
      text: words("mail.chat-began.body", { time: "Tuesday, December 29, 2:26 AM" }),
    },
  ]);
  at(now).end("chat");
  assert.ok(at(now).summary(job, { ...stored, version: 1 }));
  assert.equal(mails().length, 2);
  const text = mails()[1].text;
  assert.ok(text.includes(stored.need));
  for (const fact of stored.facts) assert.ok(text.includes(fact.value));
  const next = say(now + minute, "m2", marker);
  at(now + minute).end("chat");
  assert.ok(at(now + minute).missing(next));
  assert.deepEqual(mails()[1], {
    subject: words("mail.summary.subject", { chat: "chat" }),
    text: words("mail.summary.missing", { chat: "chat" }),
  });
  assert.ok(!JSON.stringify([...kv.list({ prefix: "outbox/" }), mails()]).includes(marker));
});

test("AC-app-134/138: approval needs sound evidence, and a spent day names when chat returns", () => {
  const { kv, ledger } = account();
  for (const bad of [
    { allowance: Number.MAX_SAFE_INTEGER + 1 },
    { credit: siteShare.allowance + 1 },
    { balance: siteShare.credit + 1 },
    { verifiedUntil: Date.now() - 1 },
    { verifiedUntil: Date.now() + 32 * day },
    { balance: 0.5 },
  ])
    assert.equal(ledger().approve({ ...funding(), ...bad }), false, JSON.stringify(bad));
  assert.equal(ledger().status(true), "ready");
  for (const proof of [
    { ...funding(), useBalance: true },
    {
      paid: siteShare.credit,
      credit: siteShare.credit,
      balance: siteShare.balance,
      verifiedUntil: Date.now() + day,
    },
  ]) {
    kv.put("funding", proof);
    assert.equal(ledger().status(true), "trouble", "cash-enabled or prepaid evidence must not activate Go");
  }
  const noon = Date.parse("2026-12-15T20:00:00Z");
  const spent = new Ledger(kv, noon);
  spent.approve({ ...funding(), verifiedUntil: noon + 20 * day });
  assert.equal(spent.reopens(), undefined);
  kv.put("day/u/2026-12-15", { value: 400_000_000, until: Date.parse("2026-12-16T00:00:00Z") });
  kv.put("day/p/2026-12-15", { value: 400_000_000, until: Date.parse("2026-12-16T08:00:00Z") });
  assert.equal(new Date(spent.reopens()!).toISOString(), "2026-12-16T08:00:00.000Z");
  const attempts: Attempt = {
    id: spent.next,
    chat: "c",
    kind: "answer",
    ...payer.subject,
    identifiedAt: noon,
  };
  assert.equal(spent.reserve(attempts), false);
});

test("AC-app-110: public facts and the visitor's own numbers may still be said", () => {
  for (const text of [
    "Read https://carthas.com/about/ or write to hello@carthas.com.",
    "You type 35 orders a day, and 60 on Fridays. Is that right?",
    "Only the person behind Carthas can give a price. What budget range fits you?",
    "I will note that in the summary. Who does the typing?",
    "The app is planned for 2027-06-01 to 2027-08-01, you said. Is that right?",
  ])
    assert.equal(mayLeave(text), true, text);
});

test("AC-app-135: only Go receipts within both bounds and with zero cash cost settle a request", async () => {
  // At 1,480 input and 40 output tokens the peak price is 492,000 billionths.
  const amounts = [undefined, -1, 0, 0.000246, 0.000492, 0.000492001];
  for (const source of ["go", "go-plus", "free", "balance", "byok"]) {
    for (const cash of [undefined, 0, 0.000246]) {
      for (const list of amounts)
        for (const allowance of amounts) {
          const response = completion("ASK\nWhat do you use today?");
          Object.assign(response.usage, { cost: cash });
          Object.assign(response.usage.opencode, { billing_source: source, list_cost: list, allowance });
          const { outcome, held, kv, sent } = await once([() => Response.json(response)]);
          const accepted =
            source === "go" &&
            cash === 0 &&
            [0.000246, 0.000492].includes(list ?? 0) &&
            [0.000246, 0.000492].includes(allowance ?? 0);
          const used = accepted ? (list === 0.000492 || allowance === 0.000492 ? 492_000 : 246_000) : 0;
          assert.deepEqual(
            [
              outcome.kind,
              sent.length,
              held(),
              siteShare.balance - kv.get<{ balance: number }>("funding")!.balance,
            ],
            [accepted ? "done" : "stopped", 1, accepted ? 3_686_400 : 6_604_800, used],
            JSON.stringify({ source, cash, list, allowance }),
          );
        }
    }
  }
});

test("AC-app-135: catalog and model requests use Go with an opaque session per chat", async () => {
  const seen: { url: string; headers: Headers }[] = [];
  const stub = mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    seen.push({ url, headers: new Headers(init?.headers) });
    return Response.json(init?.method === "POST" ? completion("ASK\nHello?") : catalogBody());
  });
  try {
    await approved(1000);
    const { funds } = account();
    for (const chat of ["a", "b"])
      for (const kind of ["answer", "summary"] as const)
        await attempt(
          funds,
          "key",
          { ...payer, chat },
          kind,
          [],
          2000,
          () => 1000,
          () => true,
        );
    assert.equal(seen.shift()?.url, "https://opencode.ai/inference/go/v1/models");
    assert.equal(seen.length, 4);
    for (const { url, headers } of seen) {
      assert.equal(url, "https://opencode.ai/inference/go/openai/v1/chat/completions");
      assert.match(headers.get("User-Agent") ?? "", /carthas.*intake/i);
      assert.match(headers.get("x-opencode-session") ?? "", /^[A-Za-z0-9_-]{43}$/);
    }
    const ids = seen.map((request) => request.headers.get("x-opencode-session"));
    assert.equal(ids[0], ids[1]);
    assert.equal(ids[2], ids[3]);
    assert.notEqual(ids[0], ids[2]);
  } finally {
    stub.mock.restore();
  }
});

test("AC-app-136: each accepted marker survives storage for both requests, never in visible text", async () => {
  const { at, say } = begun();
  const labels = ["ASK", "PERSON", "DECLINE", "RECAP", "CONFIRMED"];
  const expected: string[] = [];
  for (const [i, label] of labels.entries()) {
    const time = now + i * minute;
    const job = say(time, `m${i}`, i === 4 ? "Yes, that's right." : "We type orders twice.");
    const s = at(time);
    const raw = ["Who types them?", "I noted that.", "", "You type orders twice. Is that right?", ""][i];
    const result = await once([says(`${label}\n${raw}`)], s.lines("chat"), s.state("chat")!.agent);
    assert.ok(result.outcome.kind === "done");
    const { text, ...turn } = result.outcome.value;
    assert.ok(s.answer(job, `a${i}`, text, turn));
    const visible = s.visible.at(-1)!.message!;
    assert.equal(visible.text, text);
    assert.ok(!JSON.stringify(visible).includes(label));
    expected.push(raw ? `${label}\n${raw}` : label);
  }
  const s = at(now + 5 * minute);
  const lines = s.lines("chat"),
    known = s.state("chat")!.agent!;
  const book = account();
  const calls = provider(says("ASK\nWhat else should I note?"), says(JSON.stringify(bakery)));
  try {
    await reply(book.funds, lines, known);
    await summarize(book.funds, "key", payer, lines, known, undefined, 1000, () => true);
    assert.equal(calls.sent.length, 2);
    for (const body of calls.sent) {
      const turns: { role: string; content: string }[] = JSON.parse(body).messages;
      assert.deepEqual(
        turns.filter((t) => t.role === "assistant").map((t) => t.content),
        expected,
      );
    }
  } finally {
    calls.end();
  }
});

test("AC-app-136: premature confirmation spends the one retry on a recap with the right contact note", async () => {
  const recap = "You type orders twice. Is that right?";
  for (const contact of ["", " Call me on 702-555-0142."]) {
    const first = { ...opening[0], text: opening[0].text + contact };
    const result = await once([says("CONFIRMED"), says(`RECAP\n${recap}`)], [first]);
    assert.equal(shown(result), recap);
    const [initial, again] = result.sent.map((body) => JSON.parse(body).messages.at(-1));
    assert.equal(initial.role, "user");
    assert.equal(again.role, "system");
    assert.match(again.content, /RECAP/);
    assert.equal(again.content.includes("email"), !contact);
  }
});

test("AC-app-110/136: only recaps can repeat private contact, and only from this visitor", async () => {
  for (const [given, contact, same] of [
    ["devon@example.com", "devon@example.com", true],
    ["Devon@Example.com", "devon@example.com", true],
    ["Devon@Example.com", "devon@example.org", false],
    ["702-555-0142", "702-555-0142", true],
    ["7025550142", "702-555-0142", true],
    ["(702) 555-0142", "702-555-0142", true],
    ["702-555-0142", "7025550142", true],
    ["(702) 555-0142", "702-555-0143", false],
    ["https://evil.example/", "https://evil.example/", false],
    ["https://visitor@example.com", "https://visitor@example.com", false],
  ] as const) {
    for (const by of ["visitor", "answerer", "ai-agent"] as const) {
      for (const mark of ["ASK", "PERSON", "RECAP"]) {
        const lines: Line[] = [{ by, n: 1, id: "m1", text: `Contact: ${given}.` }];
        const text = `You gave ${contact}. Is that right?`;
        const allowed = by === "visitor" && mark === "RECAP" && same;
        assert.equal(
          shown(await once([says(`${mark}\n${text}`)], lines)),
          allowed ? text : heldBack,
          `${by} ${mark} ${given} to ${contact}`,
        );
      }
    }
  }
});

test("AC-UC-15-i-01: a yes or no answers a question; uncertainty leaves its topic open", () => {
  for (const [answer, value] of [
    ["Yes", "They all carry Android phones."],
    ["No", "Not everyone carries an Android phone."],
    ["Depends", undefined],
    ["Not sure", undefined],
  ] as const) {
    const lines: Line[] = [
      { by: "ai-agent", id: "a1", n: 1, text: "Do they all carry Android phones?" },
      { by: "visitor", id: "m1", n: 2, text: answer },
    ];
    const facts = [{ label: "devices", value: value ?? "They all carry Android phones.", message: 1 }];
    const result = draft(
      JSON.stringify({ kind: "owner", need: "Not stated yet.", facts, unknown: [] }),
      lines,
    )!;
    assert.deepEqual(result.facts, value ? [{ label: "devices", value, message_id: "m1" }] : [], answer);
    assert.deepEqual(result.unknown, value ? [] : ["devices"], answer);
  }
});

test("AC-app-111/136: misplaced facts get their own visitor source or stay open", () => {
  const lines = chat("app-reader-download");
  const need = "Recover downloads.";
  for (let message = 1; message <= 12; message++) {
    const facts = [
      { label: "devices", value: "A Pixel 8.", message },
      { label: "problem", value: "An empty list. It said nothing.", message },
      { label: "devices", value: "Pixel 8, Android 17.", message },
      { label: "problem", value: "Lost 400 essays.", message },
    ];
    const result = draft(JSON.stringify({ kind: "app-user", need, facts, unknown: ["devices"] }), lines)!;
    assert.deepEqual(
      result.facts.map((f) => f.message_id),
      ["m3", "m5"],
      `cited ${message}`,
    );
    assert.deepEqual(result.unknown, ["devices", "problem"]);
  }
  const facts = [{ label: "today", value: "Delivery slips are looked through at month’s end.", message: 8 }];
  const result = draft(
    JSON.stringify({ kind: "other", need: "Not stated.", facts, unknown: [] }),
    chat("incomplete-vague"),
  )!;
  assert.deepEqual([result.facts, result.unknown], [[], ["today"]]);
});
