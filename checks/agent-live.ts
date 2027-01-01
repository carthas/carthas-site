// The local Worker serves real sockets. Only private summaries reach the provider stand-in.
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import type { Event, Frame } from "../chat/generated/message_format.ts";
import type { Mail } from "../worker/mail.ts";
import { catalog, endpoint } from "../worker/agent/provider.ts";
import { random } from "../worker/keys.ts";
import { words } from "../site/words.ts";
import { pairPhone, request, run, tab } from "./harness.ts";
import { catalogBody, completion } from "./provider.ts";

type Asked = { max_tokens: number; messages: { role: string; content: string }[] };
type Reply = Response | Promise<Response>;
let asked: Asked[] = [];
let listed: () => Response;
let reply: (body: Asked) => Reply;
const says = (text: string) => Response.json(completion(text));
const isSummary = (body: Asked) => body.max_tokens === 1024;
async function provider(req: Request): Promise<Response> {
  if (req.url === catalog) return listed();
  assert.equal(req.url, endpoint);
  const body = (await req.json()) as Asked;
  asked.push(body);
  assert.ok(isSummary(body));
  return reply(body);
}
const fresh = (scenario: () => Promise<void>) => async () => {
  asked = [];
  listed = () => Response.json(catalogBody());
  reply = neutral;
  await request("/enable");
  await scenario();
};
// A stand-in answer that arrives when the test says so.
function held() {
  let release!: (response: Response) => void;
  const response = new Promise<Response>((resolve) => (release = resolve));
  return { response, release };
}
async function until(what: string, ready: () => boolean | Promise<boolean>) {
  for (const end = Date.now() + 5000; Date.now() < end; await sleep(20)) if (await ready()) return;
  throw Error(`Still waiting: ${what}`);
}

type Tab = Awaited<ReturnType<typeof tab>>;
// A page of its own sender, so that the limit for one sender stays out of the way.
async function open(key = random()) {
  const page = await tab(key, 0, undefined, key);
  await page.next("welcome");
  return { ...page, key };
}
let messages = 0;
// Sends one message and returns after the page shows it with the dots.
async function send(page: Tab, text: string) {
  page.send({ kind: "say", id: `v${++messages}`, text });
  const [echo] = (await page.next("visitor-events")).items;
  assert.equal(echo.message?.text, text);
  return (await page.next("writing")).id;
}
async function read(page: Tab) {
  const { items } = await page.next("visitor-events");
  assert.equal(items.length, 1);
  return items[0];
}
async function ask(page: Tab, text: string) {
  const id = await send(page, text);
  const { message } = await read(page);
  assert.deepEqual([message?.by, message?.id], ["ai-agent", id], "the dots belong to the answer");
  return message!.text;
}
type Phone = NonNullable<Awaited<ReturnType<Awaited<ReturnType<typeof pairPhone>>>>>;
async function phoneAt(after = 0) {
  const phone = await (await pairPhone())(after);
  assert.ok(phone);
  return phone;
}
async function event<K extends Event["event"]>(phone: Phone, kind: K) {
  for (;;) {
    const frame: Frame = await phone.take(kind);
    const found = frame.kind === "events" && frame.events.find((e) => e.event === kind);
    if (found) return found;
  }
}
async function settledFrame<K extends Frame["kind"]>(phone: Phone, kind: K) {
  for (;;) {
    const frame = await phone.take(kind);
    if (frame.kind === kind) return frame as Extract<Frame, { kind: K }>;
  }
}
const letters = () => request<Mail[]>("/letters");
async function letter(subject: string, count = 1) {
  const found = async () => (await letters()).filter((mail) => mail.subject === subject);
  await until(`${count} of ${subject}`, async () => (await found()).length >= count);
  return found();
}
const money = () => request<number>("/held");
const summaryHold = 3_686_400;
const start = "Help with work in our bakery.";
const written = {
  need: "Stop entering orders twice.",
  facts: [{ label: "today", quote: "Paper slips", message: 2 }],
  unknown: ["budget"],
};
const good = () => says(JSON.stringify(written));
const neutral = () => says(JSON.stringify({ need: "Not stated yet.", facts: [], unknown: [] }));
const finished = () => until("the private job to finish", async () => !(await request<boolean>("/working")));
async function finish(page: Tab, count: number) {
  page.close();
  await page.closed();
  await until(`summary ${count}`, () => asked.length === count);
  await finished();
}
async function retry(count: number) {
  await request("/pass", "due");
  await until(`summary retry ${count}`, () => asked.length === count);
  await finished();
}
async function joinedWithdrawal() {
  const phone = await phoneAt();
  const page = await open();
  await ask(page, "person");
  await ask(page, "sam@example.org");
  const { conversation } = await event(phone, "began");
  phone.send({ kind: "join", conversation, call: random(), history: phone.history, generation: 0 });
  await settledFrame(phone, "done");
  await read(page);
  page.send({ kind: "say", id: "ordinary", text: "Customers don't call back" });
  await read(page);
  await request("/pass", "live");
  assert.equal((await event(phone, "summary")).summary?.email, "sam@example.org");
  page.send({ kind: "say", id: "withdraw", text: "no reply" });
  const { items } = await page.next("visitor-events");
  assert.deepEqual(
    items.map((i) => i.message?.text),
    ["no reply", "We will not use your reply details."],
  );
  const changed = (await event(phone, "summary")).summary!;
  assert.equal(changed.email, undefined);
  assert.equal(changed.reply_by, undefined);
  console.log("AC-app-111: joined reply survives an ordinary message, no reply removes it with confirmation");
}
async function joinedPrivacy() {
  const phone = await phoneAt();
  for (const [path, answer] of [
    [["person"], "sam@example.org"],
    [["Other", "skip", "skip", "skip"], "Sam Carter"],
  ] as const) {
    const page = await open();
    for (const text of path) await ask(page, text);
    const { conversation } = await event(phone, "began");
    phone.send({ kind: "join", conversation, call: random(), history: phone.history, generation: 0 });
    await settledFrame(phone, "done");
    assert.equal((await read(page)).event, "joined");
    for (const text of [
      answer,
      "or 702-555-0142",
      "try sam@example.org",
      "Call 702—555—0143",
      "702-555-0144 / 702-555-0145",
      "Paper forms",
    ]) {
      page.send({ kind: "say", id: random(), text });
      assert.equal((await read(page)).message?.text, text);
    }
    await finish(page, asked.length + 1);
    const sent = asked.at(-1)!.messages[1].content;
    assert.match(sent, /Paper forms/);
    assert.doesNotMatch(sent, /Sam Carter|sam@example|014[2-5]/);
  }
  console.log("AC-app-111: joined identity and contact messages stay in chat, outside the summary request");
}
const unreadable = (prior: boolean) => async () => {
  if (prior) {
    const first = await open();
    await ask(first, start);
    await finish(first, 1);
    await request("/pass", "catalog");
  }
  listed = () => new Response(null, { status: 503 });
  const page = await open();
  await ask(page, start);
  await request("/pass", "live");
  await finished();
  assert.equal(asked.length, Number(prior), "no summary without current pricing and privacy");
  assert.deepEqual(await request("/api/health"), { open: false });
  await request("/pass", "probe");
  await finished();
  assert.equal(asked.length, Number(prior), "no probe without the catalog");
  listed = () => Response.json(catalogBody());
  await request("/pass", "probe");
  await finished();
  assert.equal(asked.length, Number(prior) + 1);
  assert.deepEqual(await request("/api/health"), { open: true });
  console.log(
    `AC-app-124: no request with ${prior ? "expired" : "missing"} pricing and privacy; recovery waits for a fresh catalog`,
  );
};
async function journey() {
  const phone = await phoneAt();
  const page = await open();
  reply = good;
  assert.equal(await ask(page, "other"), words("contact.messages.q15"));
  page.send({ kind: "say", id: `v${messages}`, text: "other" });
  assert.equal((await read(page)).message?.text, "other");
  assert.match(await ask(page, "person"), /request for a person/);
  await event(phone, "wants-person");
  assert.equal(await ask(page, "sam@example.org"), words("contact.messages.q15"));
  await ask(page, "Paper slips are entered twice. Can we stop that?");
  await ask(page, "Alex");
  await ask(page, "This should change");
  const recap = await ask(page, "Sam");
  assert.match(recap, /6\. Reply: sam@example.org\nIs this right/);
  assert.equal(await ask(page, "change 4"), words("contact.messages.q17"));
  const corrected = await ask(page, "skip");
  assert.doesNotMatch(corrected, /This should change/);
  assert.match(corrected, /\n4\. More: Skipped\n/);
  assert.equal(asked.length, 0);
  assert.equal(await money(), summaryHold);
  assert.equal(await ask(page, "yes"), words("contact.messages.thanks"));
  const { summary, conversation } = await event(phone, "summary");
  assert.ok(summary?.reply_by);
  assert.equal(summary.name, "Sam");
  assert.equal(summary.email, "sam@example.org");
  assert.equal(summary.facts[0].value, "Paper slips");
  assert.equal(summary.need, written.need);
  assert.equal(asked.length, 1);
  assert.doesNotMatch(JSON.stringify(asked), /sam@example|This should change/);
  const [began] = await letter(words("mail.chat-began.subject"));
  const [told] = await letter(words("mail.summary.subject", { chat: conversation }));
  assert.ok(told.text.includes(written.need) && told.text.includes("sam@example.org"));
  assert.doesNotMatch(began.text, /Sam|Paper slips/);
  assert.doesNotMatch(told.text, /Can we stop that|Is this right|This should change/);
  assert.ok(page.idle(), "no summary on the visitor connection");
  for (const text of ["Thanks", "yes"]) {
    page.send({ kind: "say", id: random(), text });
    const { items } = await page.next("visitor-events");
    assert.deepEqual(
      items.map((i) => i.message?.text),
      [text, words("contact.messages.thanks")],
    );
  }
  await request("/pass", "live");
  await finished();
  assert.equal(asked.length, 1, "no second summary after thanks");
  assert.equal(await money(), 0);
  const silent = await open();
  await ask(silent, start);
  await request("/pass", "live");
  assert.equal((await event(phone, "summary")).summary?.reply_by, undefined);
  assert.equal(asked.length, 2);
  assert.equal(await money(), 0);
  console.log(
    "AC-UC-15: fixed path, duplicate, person request, skipped edit, explicit confirmation, summary only in private and another after ten quiet minutes",
  );
}
async function heldBack() {
  const phone = await phoneAt();
  const page = await open();
  await ask(page, start);
  const cut = completion(JSON.stringify(written));
  cut.choices[0].finish_reason = "length";
  reply = () => {
    if (asked.length === 1) return Response.json(cut);
    if (asked.length === 2) return says(" ");
    const body = JSON.stringify(completion(JSON.stringify({ ...written, admin: true })));
    return new Response(
      new ReadableStream({
        start(controller) {
          for (let i = 0; i < body.length; i += 10)
            controller.enqueue(new TextEncoder().encode(body.slice(i, i + 10)));
          controller.close();
        },
      }),
    );
  };
  await request("/pass", "live");
  const { conversation } = await event(phone, "ended");
  await until("first summary", () => asked.length === 1);
  await finished();
  await retry(2);
  await retry(3);
  const subject = words("mail.summary.subject", { chat: conversation });
  const [notice] = await letter(subject);
  assert.equal(notice.text, words("mail.summary.missing", { chat: conversation }));
  await request("/pass", "due");
  assert.equal(asked.length, 3);
  assert.ok(page.idle());
  assert.equal((await letters()).filter((l) => l.subject === subject).length, 1);
  console.log(
    "AC-app-120/130: truncated, blank and fragmented invalid results left no public text and one missing-summary notice",
  );
}
async function late() {
  const phone = await phoneAt();
  const page = await open();
  await ask(page, "other");
  const { conversation: id } = await event(phone, "message");
  const act = async (kind: "join" | "leave", generation: number) => {
    phone.send({ kind, call: `${kind}${generation}`, conversation: id, generation, history: phone.history });
    await settledFrame(phone, "done");
    assert.equal((await read(page)).event, kind === "join" ? "joined" : "left");
  };
  await act("join", 0);
  page.send({ kind: "say", id: "human", text: "Please call about a job" });
  assert.equal((await read(page)).message?.id, "human");
  await act("leave", 1);
  await page.next("writing");
  assert.equal((await read(page)).message?.text, words("contact.messages.q15"));
  assert.equal(asked.length, 0);
  const slow = held();
  reply = () => slow.response;
  await request("/pass", "live");
  await until("first summary", () => asked.length === 1);
  await ask(page, "Paper slips");
  slow.release(good());
  await finished();
  assert.equal(await money(), summaryHold);
  phone.send({ kind: "load-conversations", call: "initial" });
  assert.equal((await settledFrame(phone, "conversations")).conversations[0].summary, undefined);
  reply = good;
  await request("/pass", "live");
  const first = (await event(phone, "summary")).summary!;
  const pending = held();
  reply = () => pending.response;
  await ask(page, "skip");
  await request("/pass", "live");
  await until("a late summary", () => asked.length === 3);
  page.send({ kind: "delete", call: "erase" });
  await page.next("done");
  await page.closed();
  await event(phone, "messages-deleted");
  pending.release(neutral());
  await finished();
  assert.equal(await money(), 0);
  phone.send({ kind: "load-messages", call: "words", conversation: id });
  assert.equal((await settledFrame(phone, "refused")).why, "deleted");
  phone.send({ kind: "load-conversations", call: "list" });
  const [left] = (await settledFrame(phone, "conversations")).conversations;
  assert.deepEqual([left.messages_kept, left.summary], ["deleted", first]);
  console.log(
    "AC-UC-15-m-02/17-b-02: one Leave answer, no overwritten or resurrected summary after resumption or deletion",
  );
}
const beforeTheRequest = (event: "erase" | "newer" | "expiry") => async () => {
  const page = await open();
  await ask(page, start);
  await request("/close-door");
  await request("/pass", "live");
  await until("a reservation", async () => (await request<number>("/waiting")) > 0);
  if (event === "erase") {
    page.send({ kind: "delete", call: "erase" });
    await page.next("done");
    await page.closed();
  } else if (event === "newer") await ask(page, "Stop entering orders twice");
  else await request("/pass", "catalog");
  await request("/let-in");
  await finished();
  assert.equal(asked.length, 0);
  assert.equal(await money(), event === "erase" ? 0 : summaryHold);
  console.log(`AC-app-108/124: no request left after ${event} during reservation`);
};
async function restarts() {
  const phone = await phoneAt();
  const page = await open();
  await ask(page, start);
  reply = () => says("invalid");
  await finish(page, 1);
  const { conversation } = await event(phone, "ended");
  await retry(2);
  const last = held();
  reply = () => last.response;
  await request("/pass", "due");
  await until("last try", () => asked.length === 3);
  const wake = await request<number | null>("/wakes");
  assert.ok(wake !== null && wake <= 600_000);
  await request("/restart");
  last.release(neutral());
  await request("/pass", "due");
  const [missing] = await letter(words("mail.summary.subject", { chat: conversation }));
  assert.equal(missing.text, words("mail.summary.missing", { chat: conversation }));
  assert.equal(asked.length, 3);
  assert.equal(await money(), summaryHold);
  await request("/mail-fault", "hangs");
  const next = await open();
  await ask(next, start);
  const alarm = await request<number | null>("/wakes");
  assert.ok(alarm !== null && alarm <= 300_000);
  await request("/restart");
  await request("/mail-fault", "none");
  await request("/pass", "mail");
  await letter(words("mail.chat-began.subject"));
  console.log(
    "AC-app-130/138: restart allowed no fourth try, preserved the full lost cost and woke unsent mail",
  );
}
const refusal = (name: string, requests: number, answers: () => Response) => async () => {
  const phone = await phoneAt();
  const page = await open();
  reply = answers;
  await ask(page, start);
  page.close();
  await page.closed();
  const [closed] = await letter(words("mail.offline.subject"));
  assert.equal(closed.text, words("mail.offline.stopped"));
  assert.equal((await settledFrame(phone, "site-chat")).cause, "trouble");
  await (await tab(random())).next("offline");
  await request("/pass", "due");
  assert.equal(asked.length, requests, name);
  listed = () => Response.json(catalogBody());
  await request("/enable");
  await letter(words("mail.back.subject"));
  assert.equal(await ask(await open(), start), words("contact.messages.q2"));
  console.log(`AC-app-124: ${name}, ${requests} summary requests, form until fresh evidence`);
};
const changedCatalog = async () => {
  listed = () => Response.json(catalogBody({ canonical_id: "deepseek/deepseek-v4.1-flash-0301" }));
  await refusal("changed model", 0, neutral)();
};
async function badRequest() {
  const page = await open();
  await ask(page, start);
  reply = () => new Response(null, { status: 400 });
  await finish(page, 1);
  for (const n of [2, 3]) {
    await request("/pass", "due");
    assert.equal(asked.length, n - 1, "no automatic retry for a refused input");
    const same = await open(page.key);
    await same.next("visitor-events");
    await ask(same, "Paper orders");
    await finish(same, n);
  }
  const future = await open();
  await ask(future, start);
  const { scheduled, expected, held } = await request<{ scheduled: number; expected: number; held: number }>(
    "/age-holds",
  );
  assert.equal(scheduled, expected);
  assert.equal(held, 4 * summaryHold);
  await until("outside alarm after restart", async () => (await money()) === summaryHold);
  for (let count = 4; count <= 5; count++) {
    const other = await open();
    await ask(other, start);
    await finish(other, count);
  }
  await (await tab(random())).next("offline");
  console.log(
    "AC-app-123/138: three distinct senders needed to close chat, alarm charged three receipts and retained one provision after restart",
  );
}
async function alarmStop() {
  const page = await open();
  await ask(page, start);
  reply = () => new Response(null, { status: 403 });
  await finish(page, 1);
  const [closed] = await letter(words("mail.offline.subject"));
  assert.equal(closed.text, words("mail.offline.trouble"));
  await request("/enable", summaryHold - 1);
  await request("/age-holds");
  const [, stopped] = await letter(words("mail.offline.subject"), 2);
  assert.equal(stopped.text, words("mail.offline.stopped"));
  assert.equal(asked.length, 1);
  console.log(
    "AC-app-123: the alarm notified the owner when the full unconfirmed charge exceeded the balance",
  );
}
const recover = (status: number, probe: number) => async () => {
  const page = await open();
  await ask(page, start);
  reply = () => new Response(null, { status });
  await finish(page, 1);
  if (status === 503) {
    await retry(2);
    await retry(3);
  }
  await (await tab(random())).next("offline");
  const [closed] = await letter(words("mail.offline.subject"));
  assert.equal(closed.text, words("mail.offline.trouble"));
  const before = asked.length;
  if (status === 503) {
    await request("/enable", 1);
    await request("/pass", "probe");
    await finished();
    assert.equal(asked.length, before);
    await request("/enable");
  }
  reply = () => (probe === 200 ? neutral() : new Response(null, { status: probe }));
  await request("/pass", "probe");
  if (probe === 200) {
    await letter(words("mail.back.subject"));
    await open();
  } else {
    const [, stopped] = await letter(words("mail.offline.subject"), 2);
    assert.equal(stopped.text, words("mail.offline.stopped"));
    await (await tab(random())).next("offline");
  }
  assert.equal(asked.length, before + 1);
  assert.ok(!JSON.stringify(asked.at(-1)).includes(start));
  console.log(`AC-app-124/138: ${status}, synthetic summary probe ${probe}, no visitor text`);
};
async function quiet() {
  const marker = "private-heliotrope";
  const page = await open();
  await request("/mail-fault", "refuses");
  reply = () => new Response(`refused ${marker}`, { status: 500 });
  await ask(page, `${start} ${marker}`);
  await finish(page, 1);
  await request("/break-ledger");
  await request("/pass", "due");
  await until("the agent record", async () =>
    JSON.stringify(await request("/diagnostics")).includes("agent"),
  );
  const logs = await request<string[][]>("/diagnostics");
  const operations = new Set<string>();
  for (const line of logs) {
    assert.equal(line.length, 1);
    const entry = JSON.parse(line[0]);
    assert.deepEqual(Object.keys(entry).sort(), ["at", "id", "operation"]);
    operations.add(entry.operation);
  }
  assert.deepEqual([...operations].sort(), ["agent", "mail"]);
  assert.ok(!JSON.stringify(logs).includes("private-"));
  assert.equal((await letters()).length, 0);
  await request("/mail-fault", "none");
  await request("/pass", "mail");
  await letter(words("mail.chat-began.subject"));
  console.log("AC-app-114: only operation, id and time; the unsent mail left after the sender worked");
}
await run(
  [
    joinedWithdrawal,
    joinedPrivacy,
    unreadable(false),
    unreadable(true),
    journey,
    heldBack,
    late,
    beforeTheRequest("erase"),
    beforeTheRequest("newer"),
    beforeTheRequest("expiry"),
    restarts,
    refusal("402", 1, () => new Response(null, { status: 402 })),
    refusal("Go 429", 1, () => new Response(null, { status: 429, headers: { "Retry-After": "60" } })),
    refusal("401", 1, () => new Response(null, { status: 401 })),
    refusal("another model", 1, () => Response.json({ ...completion("{}"), model: "other" })),
    changedCatalog,
    badRequest,
    alarmStop,
    recover(403, 200),
    recover(403, 403),
    recover(503, 200),
    recover(503, 402),
    quiet,
  ].map(fresh),
  { AGENT_ANSWERS: "1" },
  provider,
);
