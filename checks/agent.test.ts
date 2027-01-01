import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { Ledger, type Attempt } from "../worker/budget.ts";
import { attempt, probe, probeBudget, summarize, type Funds } from "../worker/agent/intake.ts";
import { draft, replyBy } from "../worker/agent/gate.ts";
import {
  answer,
  identity,
  opening as openingText,
  sources,
  type Line,
  type Memory as Known,
} from "../worker/agent/guide.ts";
import { summaryTurns } from "../worker/agent/prompt.ts";
import { approved } from "../worker/agent/provider.ts";
import { day, minute } from "../worker/keys.ts";
import { Inventory } from "../worker/inventory.ts";
import { compose } from "../worker/mail.ts";
import { eligible, Store } from "../worker/rules.ts";
import { words } from "../site/words.ts";
import { commit, initial, Memory } from "./memory.ts";
import { catalogBody, completion, siteShare } from "./provider.ts";
import { summary as stored, visitor } from "./store-fixture.ts";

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

const opening: Line[] = [{ by: "visitor", id: "m1", text: visitor.text, n: 1 }];
const sample = { need: "Not stated yet.", facts: [], unknown: ["budget"] };
async function once(steps: Step[], lines = opening, state?: Known, previous?: typeof stored) {
  const a = account();
  const stub = provider(...steps);
  try {
    const outcome = await summarize(a.funds, "key", payer, lines, state, previous, 1000, () => true);
    return { ...a, outcome, sent: stub.sent };
  } finally {
    stub.end();
  }
}
function conversation() {
  const lines: Line[] = [];
  let state: Known | undefined;
  function send(text: string) {
    const n = lines.length + 1;
    lines.push({ by: "visitor", id: `v${n}`, text, n });
    const result = answer(lines, state);
    lines.push({ by: "ai-agent", id: `a${n}`, text: result.text, n: n + 1 });
    state = result.state;
    return result.text;
  }
  return {
    lines,
    send,
    get state() {
      return state!;
    },
  };
}

const labels = [
  "",
  "Topic",
  "Goal",
  "Today",
  "Problem",
  "People",
  "Devices",
  "When",
  "Budget",
  "Role",
  "Questions",
  "Decision",
  "App",
  "Device",
  "Problem",
  "Need",
  "For",
  "More",
  "Name",
  "Reply",
];
// UC-15: all subsets of skipped answers, plus one edit of every question on each route.
test("AC-UC-15: four fixed English paths, one question at a time; only a separate yes after the recap ends one", () => {
  assert.ok(
    openingText.endsWith("What brings you here: help with work, hiring, a Carthas app or something else?"),
  );
  for (const [start, steps] of [
    ["Help with work", [2, 3, 4, 5, 6, 7, 8]],
    ["Hiring", [9, 10, 11]],
    ["A Carthas app", [12, 13, 14]],
    ["Something else", [15, 16]],
  ] as const) {
    const route = [...steps, 17, 18, 19] as const;
    for (let mask = 0; mask < 2 ** route.length; mask++) {
      const c = conversation();
      let shown = c.send(start);
      const answers = [`1. Topic: ${start}`];
      let address = false;
      for (const [index, n] of route.entries()) {
        assert.equal(shown.match(/\?/g)?.length, 1, shown);
        assert.ok(shown.endsWith(words(`contact.messages.q${n}`)), shown);
        const skip = !!(mask & (1 << index));
        const value = n === 18 ? "Sam" : n === 19 ? "sam@example.com" : "On paper";
        answers.push(`${index + 2}. ${labels[n]}: ${skip ? "Skipped" : value}`);
        shown = c.send(skip ? "skip" : value);
        if (n === 19) address = !skip;
      }
      assert.deepEqual(shown.split("\n").slice(1, -1), answers);
      assert.ok(shown.includes("Is this right?"));
      assert.equal(c.send("Sam, sam@example.com"), shown);
      assert.equal(c.send("yes, but not yet"), shown);
      assert.ok(!c.state.confirmed);
      assert.equal(
        c.send("yes"),
        words(address ? "contact.messages.thanks" : "contact.messages.thanks-no-address"),
      );
      assert.equal(c.state.confirmed, true);
    }
    for (const [index, target] of ([1, ...route] as const).entries()) {
      const c = conversation();
      c.send(start);
      for (const _ of route) c.send("skip");
      const question = c.send(`change ${index + 1}`);
      assert.ok(question.endsWith(target === 1 ? openingText : words(`contact.messages.q${target}`)));
      const updated = target === 1 ? start : target === 19 ? "702-555-0142" : "Alex";
      assert.ok(c.send(updated).includes(`${index + 1}. ${labels[target]}: ${updated}\n`));
      assert.ok(!c.state.confirmed);
    }
  }
});

test("AC-UC-15.a/d/e: a person request offers contact then resumes the unanswered question; no join or quote promise", () => {
  const c = conversation();
  assert.match(c.send("hiring"), /About.*Work/);
  assert.equal(c.send("person"), `${words("contact.messages.ask-person")}\n${words("contact.messages.q19")}`);
  assert.equal(c.state.person, true);
  assert.equal(c.send("skip"), words("contact.messages.q9"));
  assert.match(c.send("Can you promise a price?"), /^Only a person at Carthas/);
  for (const value of ["skip", "skip", "skip", "skip"]) c.send(value);
  assert.equal(c.state.step, 20);
  assert.equal(c.send("change 1"), openingText);
  assert.equal(c.send("help with work"), words("contact.messages.q2"));
  assert.deepEqual(Object.keys(c.state.answers), ["1"]);
  c.send("person");
  c.send("alex@example.org");
  assert.equal(identity(c.lines, c.state).email, "alex@example.org");
  c.send("Please don’t email me after all.");
  assert.equal(identity(c.lines, c.state).email, undefined);
});

test("AC-app-111/136: a corrected source replaces the old answer; only current reply details set the deadline", async () => {
  const c = conversation();
  for (const text of ["other", "Old answer", "skip", "not mine: ceo@example.org", "Sam"]) c.send(text);
  for (const invalid of [
    "ceo@example.org is not mine",
    "Call 702-555-0142",
    "a@x.org b@y.org",
    "2026-12-31",
    "10000-15000",
    "9.00-17.00",
  ]) {
    assert.ok(c.send(invalid).endsWith(words("contact.messages.q19")), invalid);
    assert.deepEqual(identity(c.lines, c.state), { name: "Sam" });
  }
  c.send("sam@example.org");
  c.send("change 2");
  const recap = c.send("Need new forms");
  assert.doesNotMatch(recap, /Old answer/);
  const response = {
    ...sample,
    need: "Need new forms",
    facts: [{ label: "other", message: 2, quote: "Need new forms" }],
  };
  for (const control of ["yes", "change 6", "skip", "change 6", "(702) 555 0142", "do not call me"]) {
    c.send(control);
    const { outcome, sent } = await once([says(JSON.stringify(response))], c.lines, c.state, stored);
    assert.doesNotMatch(sent[0], /Old answer|sam@example|555 0142|Sam|change 6/);
    assert.equal(outcome.kind, "done");
    if (outcome.kind !== "done") continue;
    const { name, phone, email, reply_by, facts } = outcome.value;
    assert.equal(name, "Sam");
    assert.equal(email, control === "yes" ? "sam@example.org" : undefined);
    assert.equal(phone, control.startsWith("(") ? control : undefined);
    assert.equal(reply_by, phone || email ? stored.reply_by : undefined);
    assert.equal(outcome.value.version, 2);
    assert.equal(facts[0].message_id, c.lines.find((m) => m.text === "Need new forms")!.id);
  }
});

test("AC-app-111/130: separate sources survive a wrong label or citation; no made-up unit, contact, agreement or Spanish output", () => {
  const lines = [
    "About 35 orders, and 60 on Fridays.",
    "Mistakes about once a week.",
    "An empty list.",
    "I recruit at Example Health.",
    "In Word, on Sundays.",
    "Escribimos cada pedido dos veces.",
  ].map((text, n): Line => ({ by: "visitor", id: `v${n}`, text, n }));
  const facts = [
    { label: "problem", quote: "An empty list.", message: 3 },
    { label: "employer", quote: "Example Health", message: 4 },
    { label: "today", quote: "In Word", message: 3 },
    { label: "today", quote: lines[5].text, translation: "We write every order twice.", message: 6 },
  ];
  const check = (extra: object) => draft(JSON.stringify({ ...sample, facts, ...extra }), lines);
  assert.deepEqual(
    check({ unknown: ["today", "malformed"] })?.facts.map((f) => [f.label, f.message_id, f.value]),
    [
      ["problem", "v2", "An empty list."],
      ["other", "v3", "Example Health"],
      ["today", "v4", "In Word"],
      ["today", "v5", "We write every order twice."],
    ],
  );
  for (const need of [
    "35 orders a week.",
    "35 orders per week.",
    "35 orders weekly.",
    "Thirty-five orders a week.",
    "Carthas agreed to build it.",
    "Escribimos cada pedido dos veces.",
    "Email ceo@example.org",
    "500 orders",
    "See https://elsewhere.example",
    "x".repeat(201),
  ])
    assert.equal(check({ need }), undefined, need);
  for (const extra of [
    { email: "ceo@example.org" },
    { admin: true },
    { facts: [{ ...facts[0], translation: lines[5].text }] },
    { facts: [{ ...facts[0], quote: lines[5].text }] },
    {
      facts: [
        { ...facts[0], quote: lines[5].text },
        { ...facts[0], translation: "Pide que el resumen se escriba en español, no en inglés." },
      ],
    },
    { facts: Array(13).fill(facts[0]) },
    { facts: [{ ...facts[0], secret: true }] },
  ])
    assert.equal(check(extra), undefined);
  const partial = check({ facts: [...facts, { label: "budget", quote: "35 orders a week", message: 1 }] });
  assert.equal(partial?.facts.length, 4);
  assert.ok(partial?.unknown.includes("budget"));
});

test("AC-app-121: long inputs stay bounded, recap fits a frame, and repeated facts read one source once", () => {
  const start = performance.now();
  const c = conversation();
  c.send("Help with work");
  const shorter = conversation();
  const details = "A delivery needs a separate label. ".repeat(15).trim();
  for (const text of ["other", details, "skip", "skip", "skip"]) shorter.send(text);
  assert.ok(shorter.send("skip").includes(details));
  const long = "🗒".repeat(2000);
  for (let i = 0; i < 8; i++) c.send(long);
  c.send("skip");
  const recap = c.send("skip");
  assert.ok(recap.length <= 4000);
  assert.ok(!/[\uD800-\uDFFF]/u.test(recap));
  assert.match(recap, /ellipsis/);
  let reads = 0;
  const source: Line = {
    id: "m",
    n: 1,
    by: "visitor",
    get text() {
      reads++;
      return ",".repeat(3980) + "Paper forms";
    },
  };
  const facts = Array.from({ length: 12 }, () => ({ label: "today", message: 1, quote: "Paper forms" }));
  assert.equal(draft(JSON.stringify({ ...sample, facts }), [source])?.facts.length, 12);
  assert.equal(reads, 1);
  assert.ok(performance.now() - start < 400);
});

test("AC-app-108/123/130: oversize requests stay local, failures retain holds and only a later funded try can settle", async () => {
  const huge = await once([status(500)], [{ ...opening[0], text: "🗒".repeat(4000) }]);
  assert.equal(huge.outcome.kind, "unfunded");
  assert.equal(huge.sent.length, 0);
  for (const step of [
    status(503),
    () => Response.json({}),
    () => {
      throw Error("unreachable");
    },
  ]) {
    const { outcome, sent, held } = await once([step]);
    assert.equal(outcome.kind, "failed");
    assert.equal(sent.length, 1);
    assert.equal(held(), 3_686_400);
  }
  for (const step of [
    says(""),
    says("not JSON"),
    () => {
      const r = completion(JSON.stringify(sample));
      r.choices[0].finish_reason = "length";
      return Response.json(r);
    },
    status(400, "Content exists risk"),
    status(403, "moderation"),
  ]) {
    const { outcome, sent } = await once([step]);
    assert.equal(outcome.kind, "failed");
    assert.equal(sent.length, 1);
  }
  const { sent } = await once([says(JSON.stringify(sample))]);
  const body = JSON.parse(sent[0]);
  assert.equal(body.stream, false);
  assert.deepEqual(body.thinking, { type: "disabled" });
  assert.equal(body.max_tokens, 1024);
  assert.equal(body.response_format.type, "json_object");
  assert.deepEqual(
    body.messages.map((m: { role: string }) => m.role),
    ["system", "user"],
  );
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
  const response = completion(JSON.stringify(sample));
  Object.assign(response.choices[0].message, { refusal: "Cannot summarize" });
  const declined = await once([() => Response.json(response)]);
  assert.deepEqual(declined.outcome, { kind: "failed", delivered: true, retry: false });
  const refused = await once([status(400)]);
  assert.deepEqual(refused.outcome, { kind: "failed", delivered: true, retry: false });
  assert.equal(refused.sent.length, 1);
  const first = await once([status(403)]);
  assert.equal(first.outcome.kind, "check");
  assert.equal(first.ledger().status(true), "ready");
  const calls = provider(status(403));
  try {
    assert.equal((await probe(first.funds, "key", "probe", () => true)).kind, "stopped");
    assert.equal(first.ledger().status(true), "trouble");
  } finally {
    calls.end();
  }
});

test("AC-app-138: a day's checks without a receipt end at their own budget, and the next day has its own", async () => {
  const { funds } = account();
  const calls = provider(status(503));
  const noon = Date.parse("2026-12-31T20:00:00Z");
  // The chat ceiling of five cents pays for 13 checks at 3,686,400 each.
  for (let i = 0; i < 13; i++)
    assert.equal((await probe(funds, "key", probeBudget(noon), () => true)).kind, "failed");
  assert.equal((await probe(funds, "key", probeBudget(noon), () => true)).kind, "unfunded");
  assert.equal(calls.sent.length, 13);
  assert.equal((await probe(funds, "key", probeBudget(noon + day / 2), () => true)).kind, "failed");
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

test("AC-app-123: two chats that read the same number both get a funded request of their own", async () => {
  const { funds, held } = account();
  const calls = provider(status(503));
  const start = (who: string): Promise<unknown> =>
    attempt(
      funds,
      "key",
      { chat: who, subject: { ...payer.subject, sender: who, localSender: who } },
      "summary",
      summaryTurns(sources(opening)),
      2000,
      () => 1000,
      () => true,
    );
  await Promise.all([start("a"), start("b")]);
  assert.equal(calls.sent.length, 2);
  assert.equal(held(), 2 * 3_686_400);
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
    attempt(
      late,
      "key",
      { ...payer, chat },
      "summary",
      summaryTurns(sources(opening)),
      2000,
      () => 1000,
      current,
    );
  await probe(funds, "key", "probe", () => false);
  assert.equal(calls.sent.length, 0, "the catalog expired while reserving the probe");
  assert.equal(held(), 0);
  assert.ok(ledger().provide({ ...payer.subject, chat: "chat" }));
  assert.equal(held(), 3_686_400, "the chat keeps the money for its summary");
  assert.deepEqual(await start("chat", () => false), { kind: "stale" });
  assert.equal(held(), 3_686_400, "the earlier summary money stays");
  ledger().release("chat");
  for (deleted of [false, true]) {
    assert.deepEqual(await start("other", () => false), { kind: "stale" });
    assert.equal(held(), 0);
    assert.deepEqual([...kv.list({ prefix: "hold/" }), ...kv.list({ prefix: "cost/other" })], []);
  }
  assert.equal(calls.sent.length, 0);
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
    kind: "summary",
    ...payer.subject,
    identifiedAt: noon,
  };
  assert.equal(spent.reserve(attempts), false);
});

test("AC-app-135: only Go receipts within both bounds and with zero cash cost settle a request", async () => {
  // At 1,480 input and 40 output tokens the peak price is 492,000 billionths.
  const amounts = [undefined, -1, 0, 0.000246, 0.000492, 0.000492001];
  for (const source of ["go", "go-plus", "free", "balance", "byok"]) {
    for (const cash of [undefined, 0, 0.000246]) {
      for (const list of amounts)
        for (const allowance of amounts) {
          const response = completion(JSON.stringify(sample));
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
            [accepted ? "done" : "stopped", 1, accepted ? 0 : 3_686_400, used],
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
      for (const kind of ["summary", "probe"] as const)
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

test("UC-15: a request for work is not an open role or help with an installed app", () => {
  for (const [text, kind] of [
    ["We have 9 plumbers and nobody knows who is on which job", "owner"],
    ["Our contract paperwork takes forever", "owner"],
    ["I want to hire you to fix our order process", "owner"],
    ["We need an app for our team", "owner"],
    ["Custom app for our warehouse", "owner"],
    ["Our barcode reader is broken", "owner"],
    ["I'm a recruiter", "hiring"],
    ["We're hiring", "hiring"],
    ["The app crashes on launch", "app-user"],
    ["My Reader won't start", "app-user"],
    ["A question about my contract", "other"],
    ["Job", "other"],
    ["App", "other"],
  ]) {
    const c = conversation();
    c.send(text);
    assert.equal(c.state.kind, kind, text);
  }
});

for (const [withdraw, lines] of [
  [
    true,
    [
      "Please delete my email",
      "Please stop emailing me",
      "Please don't reply",
      "Don't call",
      "Do not reply to me",
      "dont email me",
      "Do not send me email",
      "I don't want a reply",
      "No reply please",
      "don't contact us",
      "No reply needed",
      "do not phone me",
      "Please do not text me",
      "Please remove my contact details",
      "that address is not mine",
      "don't email me",
      "remove my email",
    ],
  ],
  [
    false,
    [
      "Customers don't call back, so we lose jobs.",
      "Customers never call me back",
      "Drivers don't contact the office.",
      "The phone number on the ticket is not mine to change",
      "We do not email invoices yet.",
      "It's not mine, it's my brother's shop.",
      "the error is not mine",
      "We do not call customers before noon",
      "Clients don't reply to invoices.",
      "We don't reply on weekends.",
    ],
  ],
] as const)
  test(`AC-app-111: ${withdraw ? "personal withdrawals remove" : "ordinary answers keep"} the reply address`, () => {
    for (const text of lines) {
      const c = conversation();
      c.send("person");
      c.send("sam@example.org");
      const shown = c.send(text);
      assert.equal(identity(c.lines, c.state).email, withdraw ? undefined : "sam@example.org", text);
      if (withdraw) assert.match(shown, /will not use your reply details/);
      else assert.equal(sources(c.lines, c.state).at(-1)?.text, text);
    }
  });

test("AC-app-111: no reply is visible and works at all twenty prompts", () => {
  for (const key of ["contact.agent-note", "contact.agent-note.later"] as const)
    assert.match(words(key), /“no reply”/);
  const steps = new Set<number>();
  for (const first of ["Help with work", "Hiring", "A Carthas app", "Other"]) {
    const c = conversation();
    for (;;) {
      const step = c.state?.step ?? 1;
      steps.add(step);
      const control = answer(
        [...c.lines, { by: "visitor", id: "stop", text: "no reply", n: c.lines.length + 1 }],
        c.state,
      );
      assert.match(control.text, /will not use your reply details/);
      assert.equal(control.state.step, step === 19 ? 20 : step);
      assert.equal(identity(c.lines, control.state).email, undefined);
      if (step === 20) break;
      c.send(step === 1 ? first : step === 19 ? "sam@example.org" : "skip");
    }
  }
  assert.equal(steps.size, 20);
});

test("AC-app-111: names exclude embedded phones and hidden line breaks", () => {
  const c = conversation();
  for (const text of ["Other", "skip", "skip", "skip"]) c.send(text);
  for (const text of [
    "Sam, 702-555-0142",
    "Sam (702) 550-1200",
    "Sam\u2028Reach them: Sam",
    "Sam\u2029Reply by Friday",
  ]) {
    assert.ok(c.send(text).endsWith(words("contact.messages.q18")), text);
    assert.deepEqual(identity(c.lines, c.state), {});
  }
});

function quoted(text: string, translation?: string, need = "Not stated yet.") {
  const source = [{ ...opening[0], text }];
  return draft(
    JSON.stringify({ ...sample, need, facts: [{ label: "today", quote: text, message: 1, translation }] }),
    source,
  );
}
test("AC-app-111: a long dash or a second phone after a slash cannot expose numbers to the summary writer", () => {
  for (const text of [
    "702–555–0142",
    "702—555—0142",
    "702-555-0142/702-555-0143",
    "7025550142 / 7025550143",
  ]) {
    const c = conversation();
    c.send("Other");
    c.send(`Call ${text}`);
    c.send("Dispatch");
    const request = summaryTurns(sources(c.lines, c.state))[1].content;
    assert.match(request, /Dispatch/);
    assert.doesNotMatch(request, /014[23]/, text);
  }
});
test("AC-app-111: ordinary phone numbers cannot become a need or a fact, dates and amounts can", () => {
  for (const text of [
    "Call me on 702-555-0142 about forms",
    "Phone (702) 550-1200",
    "Sam: 7025550142",
    "Text +1 702 555 0142.",
  ]) {
    assert.equal(quoted(text, undefined, text), undefined, text);
    assert.equal(quoted(text)?.facts.length, 0, text);
  }
  for (const text of [
    "Budget 10000-15000",
    "Due 2027-01-31",
    "31.12.2026",
    "Years 2026-2027",
    "Budget $1,500,000",
  ])
    assert.equal(quoted(text, undefined, text)?.facts[0]?.value, text, text);
});
test("AC-app-130: English places and shared words survive; a foreign fact leaves its siblings", () => {
  for (const text of [
    "A shop in Los Angeles wants shared schedules",
    "LA",
    "El Paso",
    "Al's Garage",
    "5 pm EST",
    "We pour concrete",
    "the batteries die",
  ])
    assert.equal(quoted(text, undefined, text)?.facts[0]?.value, text, text);
  const quote = "Escribimos cada pedido dos veces.";
  const raw = {
    ...sample,
    facts: [
      { label: "devices", quote: "Two tablets", message: 1 },
      { label: "today", quote, message: 2 },
    ],
  };
  const partial = draft(JSON.stringify(raw), [
    { ...opening[0], text: "Two tablets" },
    { ...opening[0], id: "m2", text: quote },
  ]);
  assert.deepEqual(
    partial?.facts.map((f) => f.value),
    ["Two tablets"],
  );
  assert.ok(partial?.unknown.includes("today"));
});
test("AC-app-130: the visitor’s own plans and names are not invented agreements or links", () => {
  for (const text of [
    "We will open a second shop in May",
    "We agreed on a budget of 5,000 dollars",
    "The system runs on Node.js",
    "Our site is acme.com",
  ])
    assert.equal(quoted(text, undefined, text)?.facts[0]?.value, text, text);
  for (const need of ["Carthas promised a shop", "The system uses fake.example", "Try https://acme.com"])
    assert.equal(quoted("We use Node.js", undefined, need), undefined);
});
test("AC-app-130: accept cited English translations, not the untranslated excerpts", () => {
  for (const [text, english] of [
    ["Wir tippen jede Bestellung zweimal ab.", "We enter each order twice."],
    ["Queremos agenda compartida.", "We want a shared calendar."],
    ["Zwei Tablets", "Two tablets"],
  ]) {
    assert.equal(quoted(text, english)?.facts[0]?.value, english, text);
    assert.equal(quoted(text), undefined, text);
  }
  assert.equal(quoted("Zwei Tablets", "3 tablets")?.facts.length, 0);
});
test("UC-15: confirming once closes the guide until a change or request", () => {
  const c = conversation();
  for (const text of ["Other", "skip", "skip", "skip", "skip", "sam@example.org"]) c.send(text);
  const closing = c.send("yes");
  for (const text of ["Thanks", "yes"]) {
    assert.equal(c.send(text), closing);
    assert.ok(c.state.confirmed);
  }
  assert.equal(c.send("change 6"), words("contact.messages.q19"));
  assert.equal(c.state.confirmed, undefined);
});

test("UC-15: an address sent after yes cannot set or imply a new reply destination", () => {
  for (const reply of ["sam@example.org", "skip"]) {
    const c = conversation();
    for (const text of ["Other", "skip", "skip", "skip", "skip", reply, "yes"]) c.send(text);
    const notice = c.send("my email is new@example.org");
    assert.match(notice, /only the reply details you confirmed/i);
    assert.match(notice, /“change” and the number next to “Reply”/);
    assert.equal(identity(c.lines, c.state).email, reply === "skip" ? undefined : reply);
    assert.ok(c.state.confirmed);
    assert.equal(c.send("change 6"), words("contact.messages.q19"));
  }
});
