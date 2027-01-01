// The AI agent's journeys through the public sockets of the local Worker. A
// stand-in answers in the provider's place, so nothing here leaves the machine.
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import type { Event, Frame, Summary, VisitorEvent } from "../chat/generated/message_format.ts";
import type { Mail } from "../worker/mail.ts";
import { catalog, endpoint } from "../worker/agent/provider.ts";
import references from "../worker/agent/references.json" with { type: "json" };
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
  return reply(body);
}
const fresh = (scenario: () => Promise<void>) => async () => {
  asked = [];
  listed = () => Response.json(catalogBody());
  reply = () => says("ASK\nHow do you do that today?");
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
const answerHold = 2_918_400,
  summaryHold = 3_686_400;

const bakery = references.find((c) => c.id === "workflow-bakery-orders")!;
// The bakery reference, shortened to the two messages that these chats hold.
const written = {
  ...bakery.summary,
  facts: [{ ...bakery.summary.facts[0], message: 2 }],
  unknown: ["budget", "timeline"],
};

async function journey() {
  const phone = await phoneAt();
  const page = await open();
  const date = ", by October, within the budget you gave";
  assert.ok(bakery.turns[11][2].includes(date));
  // These two messages name no date, and the gate holds back one that nobody gave.
  const recap = bakery.turns[11][2].replace(date, "");
  const script: [string, string, string][] = [
    [bakery.turns[0][0], `ASK\n${bakery.turns[0][2]}`, bakery.turns[0][2]],
    [bakery.turns[1][0], `RECAP\n${recap}`, recap],
    [`${bakery.turns[11][0]} It is a cafe.`, `RECAP\n${recap} It is a cafe.`, `${recap} It is a cafe.`],
    [bakery.confirm!, "CONFIRMED", words("contact.messages.thanks")],
  ];
  const seen: string[] = [];
  reply = (body) =>
    isSummary(body)
      ? says(JSON.stringify(written))
      : says(script[asked.filter((a) => !isSummary(a)).length - 1][1]);
  for (const [say, , shown] of script) {
    const text = await ask(page, say);
    assert.equal(text, shown);
    seen.push(text);
  }
  const { summary, conversation } = await event(phone, "summary");
  assert.ok(summary);
  assert.deepEqual(
    [summary.version, summary.name, summary.email, summary.need],
    [1, written.name, written.email, written.need],
  );
  assert.ok(summary.reply_by, "a way to reply gives the owner a due day");
  // AC-UC-15-main-02: the page heard messages only, and the summary not at all.
  assert.ok(page.idle());
  assert.ok(!seen.some((text) => text.includes(written.need) || text.includes('"facts"')));
  const [began] = await letter(words("mail.chat-began.subject"));
  const [told] = await letter(words("mail.summary.subject", { chat: conversation }));
  assert.ok(told.text.includes(written.need) && told.text.includes(written.email!));
  for (const mail of [began, told])
    for (const [say, , shown] of script)
      assert.ok(!mail.text.includes(say) && !mail.text.includes(shown), "a mail holds no transcript");
  assert.equal(asked.length, 5);
  await until("every receipt", async () => (await money()) === 0);

  const silent = await open();
  const noContact = { ...written, name: undefined, email: undefined };
  reply = (body) =>
    isSummary(body)
      ? says(JSON.stringify(noContact))
      : says(
          body.messages.at(-1)!.content.includes("Yes") || body.messages.at(-2)?.content.includes("Yes")
            ? "CONFIRMED"
            : `RECAP\n${recap}`,
        );
  await ask(silent, bakery.turns[0][0]);
  await ask(silent, bakery.turns[1][0]);
  assert.equal(await ask(silent, "Yes"), words("contact.messages.thanks-no-address"));
  assert.equal((await event(phone, "summary")).summary!.reply_by, undefined);
  silent.close();
  await silent.closed();
  await event(phone, "ended");

  // AC-UC-15-i-01: a closed page and ten quiet minutes each write one summary.
  const closing = await open();
  await ask(closing, bakery.turns[0][0]);
  await ask(closing, bakery.turns[1][0]);
  closing.close();
  await closing.closed();
  assert.equal((await event(phone, "summary")).summary!.version, 1);
  const again = await tab(closing.key, 0, undefined, closing.key);
  await again.next("welcome");
  await again.next("visitor-events");
  await ask(again, "One more thing.");
  await request("/pass", "live");
  assert.equal((await event(phone, "summary")).summary!.version, 2);
  assert.equal(asked.filter(isSummary).length, 4, "nothing new, no further summary");
  await until("every receipt", async () => (await money()) === 0);
  console.log(
    "AC-UC-15-main-02/i-01, AC-app-128: recap corrected and confirmed; one private summary for each confirmation, closed page and quiet chat; no summary on the page, no transcript in mail",
  );
}

async function heldBack() {
  const phone = await phoneAt();
  const page = await open();
  const pieces = (text: string) => {
    const bytes = new TextEncoder().encode(JSON.stringify(completion(text)));
    const size = Math.ceil(bytes.length / 40);
    return new Response(
      new ReadableStream({
        async start(stream) {
          for (let at = 0; at < bytes.length; at += size) {
            stream.enqueue(bytes.slice(at, at + size));
            await sleep(2);
          }
          stream.close();
        },
      }),
    );
  };
  reply = () => pieces("ASK\nThank you for writing. We will call you tomorrow.");
  assert.equal(await ask(page, bakery.turns[0][0]), words("contact.messages.held-back"));
  const cut = completion("ASK\nThat costs 500 dol");
  cut.choices[0].finish_reason = "length";
  const broken = JSON.stringify(completion("ASK\nHello")).slice(0, 200);
  const bad = [says("   "), Response.json(cut), new Response(broken)];
  for (const first of bad) {
    const before = asked.length;
    reply = () => (asked.length === before + 1 ? first : says("ASK\nWho does the typing?"));
    assert.equal(await ask(page, "Go on."), "Who does the typing?");
    assert.equal(asked.length, before + 2);
  }
  // AC-app-130: three funded tries, then the owner hears that no summary came.
  reply = () => says('{"kind":"owner","need":"Orders","facts":[],"unknown":[],"admin":true}');
  const before = asked.length;
  page.close();
  await page.closed();
  const { conversation } = await event(phone, "ended");
  for (let tries = 1; tries <= 3; tries++) {
    await until(`summary try ${tries}`, () => asked.length === before + tries);
    await sleep(50);
    await request("/pass", "due");
  }
  const [missing] = await letter(words("mail.summary.subject", { chat: conversation }));
  assert.equal(missing.text, words("mail.summary.missing", { chat: conversation }));
  await request("/pass", "due");
  assert.equal(asked.length, before + 3, "no fourth try");
  console.log(
    "AC-app-110/120/130: a commitment in 40 fragments gave only the fixed line; blank, cut and broken answers were asked for once more; three bad summaries gave one missing-summary notice",
  );
}

async function late() {
  const phone = await phoneAt();
  const { history } = phone;
  const page = await open();
  const first = held();
  reply = () => first.response;
  await send(page, bakery.turns[0][0]);
  const { conversation: id } = await event(phone, "message");
  const act = async (kind: "join" | "leave", generation: number) => {
    phone.send({ kind, call: `${kind}${generation}`, conversation: id, generation, history });
    await settledFrame(phone, "done");
    const expected: VisitorEvent["event"] = kind === "join" ? "joined" : "left";
    assert.equal((await read(page)).event, expected);
  };
  await until("the first request", () => asked.length === 1);
  await act("join", 0);
  first.release(says("ASK\nLate words."));
  await until("the late receipt", async () => (await money()) === summaryHold);
  assert.ok(page.idle(), "a late answer reaches nobody");
  // AC-UC-17-b-02: Leave brings exactly one answer to the pending turn.
  const second = held();
  reply = () => second.response;
  await act("leave", 1);
  await page.next("writing");
  await until("the second request", () => asked.length === 2);
  await act("join", 2);
  await act("leave", 3);
  await page.next("writing");
  reply = () => says("ASK\nWho does the typing?");
  second.release(says("ASK\nLate words."));
  assert.equal((await read(page)).message?.text, "Who does the typing?");
  assert.equal(asked.length, 3);

  // A newer message takes the place of the answer that was on its way.
  const third = held();
  reply = () => third.response;
  await send(page, "First part.");
  await until("the third request", () => asked.length === 4);
  await send(page, "Second part.");
  reply = () => says("ASK\nIs that all?");
  third.release(says("ASK\nLate words."));
  assert.equal((await read(page)).message?.text, "Is that all?");

  // AC-UC-15-m-02: the finished summary survives, every word and the late answer do not.
  await request("/summary", { id, value: { ...summaryOf(), version: 1 } });
  const fourth = held();
  reply = () => fourth.response;
  await send(page, "One more.");
  await until("the fourth request", () => asked.length === 6);
  page.send({ kind: "delete", call: "erase" });
  await page.next("done");
  await page.closed();
  assert.equal((await event(phone, "messages-deleted")).conversation, id);
  const before = await money();
  fourth.release(says("ASK\nLate words."));
  await until("the receipt after deletion", async () => (await money()) < before);
  assert.equal(await money(), 0);
  phone.send({ kind: "load-messages", call: "words", conversation: id });
  assert.equal((await settledFrame(phone, "refused")).why, "deleted");
  phone.send({ kind: "load-conversations", call: "list" });
  const [left] = (await settledFrame(phone, "conversations")).conversations;
  assert.deepEqual([left.messages_kept, left.summary?.need], ["deleted", written.need]);

  // A restart loses the answer on its way: no second request, and the page hears it.
  const other = await open();
  const lost = held();
  reply = () => lost.response;
  await send(other, bakery.turns[0][0]);
  await until("the last request", () => asked.length === 7);
  await request("/restart");
  const back = await tab(other.key, 0, undefined, other.key);
  assert.equal((await back.next("welcome")).waiting, true);
  await back.next("visitor-events");
  await request("/pass", "answering");
  assert.equal((await back.next("offline")).forget, false);
  lost.release(says("ASK\nLate words."));
  await sleep(100);
  assert.ok(back.idle());
  assert.equal(asked.length, 7);
  assert.equal(await money(), answerHold + summaryHold, "the lost request keeps its whole hold");
  reply = () => says("ASK\nWho does the typing?");
  assert.equal(await ask(back, "Hello again."), "Who does the typing?");
  console.log(
    "AC-UC-15-m-02, AC-UC-17-b-02: late answers after Join, a newer message, deletion and a restart were stored nowhere; Leave brought one answer; the summary outlived the words",
  );
}
function summaryOf(): Summary {
  const { kind, need } = written;
  return { kind: kind as Summary["kind"], need, facts: [], unknown: [], version: 1, written_at: Date.now() };
}

// One refusal: one request, a closed chat, one notice, and only the owner opens it again.
const refusal = (name: string, requests: number, answers: () => Response) => async () => {
  const phone = await phoneAt();
  assert.equal(phone.status.open, true);
  const page = await open();
  reply = answers;
  await send(page, bakery.turns[0][0]);
  await page.next("offline");
  assert.equal(asked.length, requests, name);
  const [closed] = await letter(words("mail.offline.subject"));
  assert.equal(closed.text, words("mail.offline.stopped"));
  assert.equal((await settledFrame(phone, "site-chat")).cause, "trouble");
  const next = await tab(random());
  await next.next("offline");
  page.send({ kind: "say", id: "again", text: "Hello?" });
  await page.next("offline");
  await request("/pass", "due");
  assert.equal(asked.length, requests, `${name}: no call after the refusal`);
  assert.equal((await letters()).filter((mail) => mail.subject === words("mail.offline.subject")).length, 1);
  listed = () => Response.json(catalogBody());
  await request("/enable");
  const [open_] = await letter(words("mail.back.subject"));
  assert.equal(open_.text, words("mail.back.body"));
  const visitor = await open();
  reply = () => says("ASK\nWho does the typing?");
  assert.equal(await ask(visitor, bakery.turns[0][0]), "Who does the typing?");
  console.log(`AC-app-124: ${name}: ${requests} paid calls, form, one notice, open again after new evidence`);
};
const changedCatalog = async () => {
  listed = () => Response.json(catalogBody({ canonical_id: "deepseek/deepseek-v4.1-flash-0301" }));
  await refusal("changed model in the public list", 0, () => says("ASK\nHello?"))();
};

async function recovery() {
  await phoneAt();
  const down = () => new Response("unavailable", { status: 503 });
  reply = down;
  for (let failed = 1; failed <= 3; failed++) {
    const page = await open();
    await send(page, bakery.turns[0][0]);
    await page.next("offline");
    assert.equal(asked.length, 2 * failed, "one quiet retry for each answer");
  }
  const [closed] = await letter(words("mail.offline.subject"));
  assert.equal(closed.text, words("mail.offline.trouble"));
  await (await tab(random())).next("offline");
  const probes = async () => {
    await request("/pass", "probe");
    await sleep(100);
    return asked.length;
  };
  assert.equal(await probes(), 7, "one request for one check");
  const synthetic = asked[6].messages.map((m) => m.content).join("\n");
  assert.ok(!synthetic.includes(bakery.turns[0][0]), "a check holds no visitor's words");
  // The budget is empty when the next check is due.
  await request("/enable", 1);
  reply = () => says("ASK\nWho does the typing?");
  assert.equal(await probes(), 7);
  await (await tab(random())).next("offline");
  await request("/enable");
  assert.equal(await probes(), 8);
  await letter(words("mail.back.subject"));
  assert.equal((await letters()).filter((mail) => mail.subject === words("mail.back.subject")).length, 1);
  assert.equal((await letters()).filter((mail) => mail.text === words("mail.offline.trouble")).length, 1);
  const page = await open();
  assert.equal(await ask(page, bakery.turns[0][0]), "Who does the typing?");
  console.log(
    "AC-app-138: three failures closed the chat; one synthetic check at a time, none without budget; a good one opened it again with one notice for each change",
  );
}

// What may happen while the ledger still reserves the money for a request.
async function beforeTheRequest() {
  const phone = await phoneAt();
  const { history } = phone;
  const arrives = () => until("a reservation", async () => (await request<number>("/waiting")) > 0);
  const erase = async (page: Tab) => {
    page.send({ kind: "delete", call: "erase" });
    await page.next("done");
    await page.closed();
  };
  // Long enough for a request to leave after the reservation, if one would.
  const settled = async (requests: number, left: number, why: string) => {
    await request("/let-in");
    await sleep(100);
    assert.equal(asked.length, requests, why);
    assert.equal(await money(), left, why);
  };
  const first = await open();
  await request("/close-door");
  await send(first, bakery.turns[0][0]);
  await arrives();
  await erase(first);
  await settled(0, 0, "deleted words before the first answer");

  const second = await open();
  await ask(second, bakery.turns[0][0]);
  await request("/close-door");
  second.close();
  await second.closed();
  await arrives();
  const back = await open(second.key);
  await back.next("visitor-events");
  await erase(back);
  await settled(1, 0, "deleted words before the summary");

  const third = await open();
  await request("/close-door");
  await send(third, bakery.turns[0][0]);
  await arrives();
  // The phone also heard the two deleted chats. The third one is still open.
  const heard = new Set<string>();
  while (heard.size < 3) heard.add((await event(phone, "message")).conversation);
  const conversation = [...heard][2];
  phone.send({ kind: "join", call: "join", conversation, generation: 0, history });
  assert.equal((await settledFrame(phone, "done")).call, "join");
  await settled(1, 0, "a person answers");
  console.log(
    "AC-app-107/108: Delete and Join during a reservation: no request left for an answer or a summary, and all money came back",
  );
}

// Each kind of work on its way keeps an alarm, which alone wakes a restarted object.
async function restarts() {
  const phone = await phoneAt();
  const wakes = async (within: number, what: string) => {
    const ms = await request<number | null>("/wakes");
    assert.ok(ms !== null && ms <= within, `${what}: wakes in ${ms}`);
  };
  const page = await open();
  await ask(page, bakery.turns[0][0]);
  const first = held();
  reply = () => first.response;
  page.close();
  await page.closed();
  const { conversation } = await event(phone, "ended");
  await until("the first try", () => asked.length === 2);
  await wakes(60_000, "the first try");
  reply = () => says("no summary");
  first.release(says("no summary"));
  await sleep(50);
  await request("/pass", "due");
  await until("the second try", () => asked.length === 3);
  await sleep(50);
  reply = () => held().response;
  await request("/pass", "due");
  await until("the third try", () => asked.length === 4);
  await request("/restart");
  await request("/pass", "due");
  const [missing] = await letter(words("mail.summary.subject", { chat: conversation }));
  assert.equal(missing.text, words("mail.summary.missing", { chat: conversation }));
  assert.equal(asked.length, 4, "a restart wins no fourth try");

  const other = await open();
  await send(other, bakery.turns[0][0]);
  await until("the answer's request", () => asked.length === 5);
  await wakes(20_000, "an answer");
  reply = () => says("ASK\nHow do you do that today?");
  await request("/restart");
  await request("/pass", "answering");
  await request("/mail-fault", "hangs");
  const last = await open();
  await ask(last, bakery.turns[0][0]);
  await wakes(5 * 60_000, "an unsent mail");
  await request("/pass", "mail");
  const pause = await request<number>("/wakes");
  assert.ok(pause > 50_000, `a mail that never ends wakes the object again in ${pause}`);
  await request("/restart");
  await request("/mail-fault", "none");
  const before = (await letters()).length;
  await request("/pass", "mail");
  await until("the mail after a restart", async () => (await letters()).length > before);
  console.log(
    "AC-app-130/138: a summary, an answer and a mail on their way each kept an alarm; a restart won no fourth try and lost no mail",
  );
}

async function badRequest() {
  const page = await open();
  reply = () => new Response(null, { status: 400 });
  for (const [message] of bakery.turns.slice(0, 3)) {
    await send(page, message);
    await page.next("offline");
  }
  await open();
  assert.equal(asked.length, 3);
  const { scheduled, expected, held } = await request<{ scheduled: number; expected: number; held: number }>(
    "/age-holds",
  );
  assert.equal(scheduled, expected, "wake for the oldest request or an earlier expiry");
  assert.equal(held, 3 * answerHold + summaryHold, "no charge before five minutes");
  await until("the outside alarm after restart", async () => (await money()) === summaryHold);
  for (let i = 0; i < 2; i++) {
    const other = await open();
    await send(other, bakery.turns[0][0]);
    await other.next("offline");
  }
  await (await tab(random())).next("offline");
  console.log(
    "AC-app-123/138: only three distinct senders with unexplained 400s closed chat; after restart the outside alarm charged the requests, not the future summary",
  );
}

async function alarmStop() {
  const page = await open();
  reply = () => new Response(null, { status: 403 });
  await send(page, bakery.turns[0][0]);
  await page.next("offline");
  const [closed] = await letter(words("mail.offline.subject"));
  assert.equal(closed.text, words("mail.offline.trouble"));
  // During an outage the balance limit alone does not replace the outage notice.
  await request("/enable", answerHold - 1);
  await request("/age-holds");
  const [, stopped] = await letter(words("mail.offline.subject"), 2);
  assert.equal(stopped.text, words("mail.offline.stopped"));
  assert.equal(asked.length, 1);
  console.log(
    "AC-app-123/138: an alarm found a short balance and notified the owner without new chat traffic",
  );
}

const forbidden = (summary: boolean, denied: boolean) => async () => {
  const page = await open();
  if (summary) await ask(page, bakery.turns[0][0]);
  reply = () => new Response(null, { status: 403 });
  if (summary) {
    page.close();
    await page.closed();
  } else {
    await send(page, bakery.turns[0][0]);
    await page.next("offline");
  }
  const [closed] = await letter(words("mail.offline.subject"));
  assert.equal(closed.text, words("mail.offline.trouble"));
  await (await tab(random())).next("offline");
  if (!denied) reply = () => says("ASK\nWho does the typing?");
  await request("/pass", "probe");
  if (denied) {
    const [, stopped] = await letter(words("mail.offline.subject"), 2);
    assert.equal(stopped.text, words("mail.offline.stopped"));
    await (await tab(random())).next("offline");
  } else {
    await letter(words("mail.back.subject"));
    await open();
  }
  assert.equal(asked.length, summary ? 3 : 2);
  assert.ok(!JSON.stringify(asked.at(-1)).includes(bakery.turns[0][0]));
  console.log(
    `AC-app-124/138: unknown 403 on ${summary ? "summary" : "answer"}; the probe ${denied ? "confirmed the stop" : "reopened chat"}`,
  );
};

// Answers that arrive and cannot be used count once for each visitor.
async function oneVisitor() {
  const fails = async (page: Tab, answer: () => Response) => {
    reply = answer;
    await send(page, bakery.turns[0][0]);
    await page.next("offline");
  };
  const blank = () => says("   ");
  const sender = random();
  for (let chats = 0; chats < 3; chats++) {
    const page = await tab(random(), 0, undefined, sender);
    await page.next("welcome");
    await fails(page, blank);
  }
  await fails(await open(), blank);
  const happy = await open();
  reply = () => says("ASK\nWho does the typing?");
  await ask(happy, bakery.turns[0][0]);
  // A good answer starts the count again. Two visitors and one silence make three.
  await fails(await open(), blank);
  const last = await open();
  await fails(last, blank);
  await open();
  await fails(last, () => new Response("unavailable", { status: 503 }));
  await (await tab(random())).next("offline");
  console.log(
    "AC-app-138: unusable answers count once for each visitor, so that one visitor closes nothing; a silent service counts each time",
  );
}

// The provider ends its service to this account, or changes the model, while it is down.
const stopWhileDown = (name: string, paid: number, change: () => void) => async () => {
  await phoneAt();
  reply = () => new Response("unavailable", { status: 503 });
  for (let failed = 0; failed < 3; failed++) {
    const page = await open();
    await send(page, bakery.turns[0][0]);
    await page.next("offline");
  }
  const [closed] = await letter(words("mail.offline.subject"));
  assert.equal(closed.text, words("mail.offline.trouble"));
  change();
  await request("/pass", "catalog");
  const probed = held();
  const answers = reply;
  reply = () => probed.response;
  await request("/pass", "probe");
  if (paid) {
    await until("the check", () => asked.length === 6 + paid);
    const ms = await request<number | null>("/wakes");
    assert.ok(ms !== null && ms <= 5 * 60_000, `a check on its way wakes in ${ms}`);
    probed.release(await answers({ max_tokens: 384, messages: [] }));
  }
  const [, stopped] = await letter(words("mail.offline.subject"), 2);
  assert.equal(stopped.text, words("mail.offline.stopped"));
  await request("/pass", "probe");
  await sleep(100);
  assert.equal(asked.length, 6 + paid, "a stop ends the checks too");
  console.log(`AC-app-124: ${name} during an outage: ${paid} paid checks, and the owner hears of the stop`);
};
const otherModel = () => {
  listed = () => Response.json(catalogBody({ canonical_id: "deepseek/deepseek-v4.1-flash-0301" }));
};
async function listBeforeSummary() {
  const phone = await phoneAt();
  const page = await open();
  await ask(page, bakery.turns[0][0]);
  otherModel();
  await request("/pass", "catalog");
  page.close();
  await page.closed();
  const { conversation } = await event(phone, "ended");
  const [missing] = await letter(words("mail.summary.subject", { chat: conversation }));
  assert.equal(missing.text, words("mail.summary.missing", { chat: conversation }));
  assert.equal(asked.length, 1);
  console.log(
    "AC-app-124: a summary on a later day reads the public list first, and a changed model stops it",
  );
}

async function quiet() {
  const marker = "private-heliotrope";
  const page = await open();
  await request("/mail-fault", "refuses");
  reply = () => new Response(`refused: ${marker}`, { status: 500 });
  await send(page, `${bakery.turns[0][0]} ${marker}`);
  await page.next("offline");
  // The ledger breaks in the middle of an answer: the page still hears the end.
  await request("/break-ledger");
  await send(page, `Again ${marker}`);
  await until("the agent's record", async () =>
    JSON.stringify(await request("/diagnostics")).includes("agent"),
  );
  await request("/pass", "answering");
  await page.next("offline");
  reply = () => says(`{"need":"${marker}"}`);
  page.close();
  await page.closed();
  await request("/pass", "due");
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
  // A mail that failed waits, and leaves once the sender works.
  assert.equal((await letters()).length, 0);
  await request("/mail-fault", "none");
  await request("/pass", "mail");
  await letter(words("mail.chat-began.subject"));
  console.log(
    "AC-app-114: failures of the agent and of mail left only operation, id and time; the unsent mail left after the sender worked",
  );
}

await run(
  [
    journey,
    heldBack,
    late,
    refusal("402", 1, () => new Response('{"error":{"message":"Insufficient balance"}}', { status: 402 })),
    refusal("budget 429", 1, () =>
      Response.json(
        { error: { message: "Upstream request failed: Policy budget exceeded" } },
        { status: 429, headers: { "Retry-After": "60" } },
      ),
    ),
    refusal("401", 1, () => new Response(null, { status: 401 })),
    badRequest,
    alarmStop,
    forbidden(false, false),
    forbidden(false, true),
    forbidden(true, false),
    forbidden(true, true),
    refusal("another model", 1, () =>
      Response.json({ ...completion("ASK\nHello?"), model: "deepseek-v4.1-pro" }),
    ),
    changedCatalog,
    recovery,
    oneVisitor,
    beforeTheRequest,
    restarts,
    stopWhileDown("402", 1, () => (reply = () => new Response("", { status: 402 }))),
    stopWhileDown("another model", 0, otherModel),
    listBeforeSummary,
    quiet,
  ].map(fresh),
  { AGENT_ANSWERS: "1" },
  provider,
);
