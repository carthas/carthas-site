import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import type { Event, Frame } from "../chat/generated/message_format.ts";
import type { Mail } from "../worker/owner.ts";
import { random } from "../worker/keys.ts";
import { words } from "../site/words.ts";
import { pairPhone, request, run, tab } from "./harness.ts";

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
const start = "Help with work in our bakery.";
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
    page.close();
    await page.closed();
    const { summary } = await event(phone, "summary");
    assert.ok(summary);
    assert.equal(summary.email, undefined);
    assert.equal(summary.name, undefined);
    assert.equal(summary.reply_by, undefined);
    const [told] = await letter(words("mail.summary.subject", { chat: conversation }));
    assert.doesNotMatch(told.text, /Sam Carter|sam@example|014[2-5]|Paper forms/);
  }
  console.log("AC-app-111: messages to a person never become answers to guide questions");
}
async function journey() {
  const phone = await phoneAt();
  const page = await open();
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
  assert.equal((await letters()).filter((m) => m.subject.startsWith("Chat answers:")).length, 0);
  assert.equal(await ask(page, "yes"), words("contact.messages.thanks"));
  const { summary, conversation } = await event(phone, "summary");
  assert.ok(summary?.reply_by);
  assert.equal(summary.name, "Sam");
  assert.equal(summary.email, "sam@example.org");
  assert.equal(summary.need, "Paper slips are entered twice. Can we stop that?");
  const [began] = await letter(words("mail.chat-began.subject"));
  const [told] = await letter(words("mail.summary.subject", { chat: conversation }));
  assert.ok(told.text.includes(summary.need) && told.text.includes("sam@example.org"));
  assert.doesNotMatch(began.text, /Sam|Paper slips/);
  assert.doesNotMatch(told.text, /Is this right|This should change/);
  assert.ok(page.idle(), "no summary on the visitor connection");
  for (const text of ["Thanks", "yes"]) {
    page.send({ kind: "say", id: random(), text });
    const { items } = await page.next("visitor-events");
    assert.deepEqual(
      items.map((i) => i.message?.text),
      [text, words("contact.messages.confirmed")],
    );
  }
  await request("/pass", "live");
  const silent = await open();
  await ask(silent, start);
  await request("/pass", "live");
  const other = await event(phone, "summary");
  assert.notEqual(other.conversation, conversation, "no second list after thanks");
  assert.equal(other.summary?.reply_by, undefined);
  console.log(
    "AC-UC-15: fixed path, duplicate, person request, skipped edit, explicit confirmation, private mail and quiet close",
  );
}
async function longAnswer() {
  const page = await open();
  const phone = await phoneAt();
  const details =
    "Check dispatch.\nReach them: quoted text.\n" +
    "The return desk checks the order twice. ".repeat(75) +
    "Between 1250-1375 orders, 1/15/2027 - 2/15/2027.";
  await ask(page, "Other");
  await ask(page, details);
  await ask(page, "Dispatch");
  await ask(page, "Skip");
  await ask(page, "Skip");
  await ask(page, "skip");
  assert.equal(await ask(page, "yes"), words("contact.messages.thanks-no-address"));
  const { conversation, summary } = await event(phone, "summary");
  assert.ok(summary?.facts[1].value.endsWith("…"));
  const [mail] = await letter(words("mail.summary.subject", { chat: conversation }));
  assert.ok(mail.text.includes(`Need: ${details.replaceAll("\n", "\n  ")}\nFor: Dispatch`));
  assert.match(mail.text, /^No email address or phone number for a reply\.$/m);
  assert.doesNotMatch(mail.text, /Reply by:/);
  console.log(
    "AC-app-111: the phone excerpt fits and the owner receives the full answer including numeric ranges",
  );
}
async function quiet() {
  const marker = "private-heliotrope";
  const page = await open();
  const phone = await phoneAt();
  await request("/mail-fault", "refuses");
  for (const text of ["Other", marker, "skip", "skip", "skip", "sam@example.org", "yes"])
    await ask(page, text);
  const { conversation } = await event(phone, "summary");
  await ask(page, "no reply");
  await ask(page, "yes");
  await until("mail failure", async () => JSON.stringify(await request("/diagnostics")).includes("mail"));
  const logs = await request<string[][]>("/diagnostics");
  const operations = new Set<string>();
  for (const line of logs) {
    assert.equal(line.length, 1);
    const entry = JSON.parse(line[0]);
    assert.deepEqual(Object.keys(entry).sort(), ["at", "id", "operation"]);
    operations.add(entry.operation);
  }
  assert.deepEqual([...operations].sort(), ["mail"]);
  assert.ok(!JSON.stringify(logs).includes("private-"));
  assert.equal((await letters()).length, 0);
  const wake = await request<number | null>("/wakes");
  assert.ok(wake !== null && wake <= 300_000, "a pending notice must wake the mailer");
  await request("/restart");
  await request("/mail-fault", "none");
  await request("/pass", "mail");
  await letter(words("mail.chat-began.subject"));
  const [retried] = await letter(words("mail.summary.subject", { chat: conversation }));
  assert.ok(retried.text.includes(marker));
  assert.doesNotMatch(retried.text, /sam@example|Reply by:/);
  assert.equal((await letters()).length, 2);
  console.log("AC-app-114: only operation, id and time; the unsent mail left after the sender worked");
}
await run(
  [joinedWithdrawal, joinedPrivacy, journey, longAnswer, quiet].map((scenario) => async () => {
    await request("/enable");
    await scenario();
  }),
  { GUIDE: "1" },
);
