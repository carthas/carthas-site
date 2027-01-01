// The owner command as its own process against the local chat service.
// Source: design/contact/owner-command.md, AC-app-104, 125, 126 and 129.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encode, random } from "../worker/keys.ts";
import { between, mf, pairPhone, request, run, tab } from "./harness.ts";
import { reply, summary, visitor } from "./store-fixture.ts";

const folder = mkdtempSync(join(tmpdir(), "carthas-chat-"));
const key = join(folder, "key"),
  other = join(folder, "other");
async function makeKey(file: string) {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ]);
  writeFileSync(file, JSON.stringify(await crypto.subtle.exportKey("jwk", pair.privateKey)));
  return encode(await crypto.subtle.exportKey("raw", pair.publicKey));
}
const owner = await makeKey(key);
await makeKey(other);

// The service acts on the lost call before its answer is dropped. A lost challenge gets
// silence instead, so that the command has to give up by itself.
let lost: string | undefined;
const passes = new Set<string>();
const calls: string[] = [];
const line = await between(({ call, pass }) => {
  calls.push(call);
  if (pass) passes.add(pass);
  return call !== lost ? "answer" : call === "challenge" ? "silence" : "drop";
});

type Options = { input?: string; losing?: string; as?: string };
async function owned(words: string[], { input = "", losing, as = key }: Options = {}) {
  lost = losing;
  const args = ["-m", "checks.command", line.address, as, losing === "challenge" ? "2" : "10", ...words];
  const child = spawn(process.env.PYTHON!, args, { env: { ...process.env, TZ: "America/Los_Angeles" } });
  let out = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => (out += chunk));
  child.stdin.end(input);
  const code = await new Promise((resolve) => child.on("close", resolve));
  return { code, out };
}
async function says(words: string, expected: RegExp, options?: Options) {
  const { code, out } = await owned(words.split(" "), options);
  assert.match(out, expected, words);
  assert.equal(code, 0, out);
  return out;
}
async function stops(words: string, expected: RegExp, options?: Options) {
  const { code, out } = await owned(words.split(" "), options);
  assert.match(out, expected, words);
  assert.equal(code, 1, out);
  return out;
}
const yes = { input: "yes\n" };
const unconfirmed = /^(.*Type yes: )?Not confirmed\. Run it again; that does no harm\.$/ms;
const asked = () =>
  existsSync(`${key}.asked`) ? readFileSync(`${key}.asked`, "utf8").split("\n").length - 1 : 0;
async function pairNamed(name: string) {
  const out = await says("phones pair", /^https:\/\/carthas\.com\/pair\/#[\w-]{43}$/m);
  return pairPhone("plain", { code: out.match(/#([\w-]{43})/)![1], name });
}
async function chatting(text = visitor.text, visitorKey = random()) {
  const page = await tab(visitorKey);
  await page.next("welcome");
  page.send({ ...visitor, text });
  await page.next("visitor-events");
  return Object.assign(page, { key: visitorKey });
}

async function approval() {
  // AC-app-129 on a stand-in: each run asks, and an approval never outlives its run.
  const before = asked();
  await says("phones", /^No phone is paired\.$/m);
  writeFileSync(`${key}.refuse`, "");
  calls.length = 0;
  await stops("phones", /^Not approved\. Nothing was done\.$/m);
  assert.deepEqual(calls, ["challenge"]);
  assert.equal(asked(), before + 2);
  passes.clear();
  for (const _ of [1, 2]) await says("phones", /No phone/);
  assert.equal(passes.size, 2);
  await stops("phones", /does not know this Mac's key\. Nothing was done\./, { as: other });
  await stops("phones", /is not set up/, { as: join(folder, "missing") });
  await stops("phones pear", /^carthas-chat phones pair/m);
  await stops("restore tomorrow", /Write the time like this/);
  const guarded = {
    phones: {},
    pair: {},
    unpair: { phone: "p" },
    chats: {},
    chat: { id: "chat" },
    delete: { id: "chat" },
    site: { open: false },
    copies: {},
    "allow-copies": { key: owner },
    loss: { time: 1 },
    restore: { time: 1 },
    invented: {},
  };
  await request("/fund");
  assert.deepEqual(await request("/api/health"), { open: false }, "site on is required before first opening");
  await says("site on", /^The chat is open for new visitors\.$/m);
  for (const [call, details] of Object.entries(guarded))
    for (const pass of [undefined, null, 1, true, "", {}, [], random(), "x".repeat(65), owner]) {
      const answer = await fetch(new URL("/api/computer", await mf.ready), {
        method: "POST",
        body: JSON.stringify({ call, pass, ...details }),
      });
      assert.equal(answer.status, 403, `${call} without a pass`);
      assert.equal(await answer.text(), "null");
    }
  for (const losing of ["challenge", "open"]) await stops("site off", unconfirmed, { losing });
  assert.deepEqual(await request("/api/health"), { open: true }, "no pass, no change");
  console.log(
    "AC-app-129: one prompt for each run; a refusal after an approval got nothing; another key refused; every call refused ten kinds of wrong pass",
  );
}

async function phones() {
  // AC-app-125/126: pairing with the command's link, its lost receipt, and revocation by name.
  await request("/enable");
  const old = (await says("phones pair", /It pairs one phone and ends on/)).match(/#([\w-]{43})/)![1];
  const first = await pairNamed("Office");
  await assert.rejects(pairPhone("plain", { code: old, name: "Old link" }), /pairing with fresh proof/);
  assert.deepEqual(await first.retry(), first.receipt);
  await says("phones", /^Office: paired on .+, not connected yet$/m);
  const connected = (await first())!;
  await says("phones", /^Office: paired on .+, last connected .+ P[SD]T$/m);
  await stops("phones unpair Offce", /No paired phone has that name\. Nothing was done\./);
  await stops("phones unpair Office", /This is the last paired phone\..+Nothing was done\./s, {
    input: "no\n",
  });
  assert.deepEqual(await first.retry(), first.receipt);
  await stops("phones unpair Office", unconfirmed, { ...yes, losing: "unpair" });
  await connected.closed();
  await first(undefined, "revoked");
  assert.deepEqual(await first.retry(), { error: "code" });
  await says("phones unpair office", /^Already shut out, not empty yet\.$/m);
  await says("phones", /^No phone is paired\.\nOffice: shut out, not empty yet$/m);
  const twins = [await pairNamed("Pocket phone"), await pairNamed("Pocket phone")];
  await stops("phones unpair Pocket phone", /2 phones have that name\. Use one of these ids/);
  const quiet = await says(`phones unpair ${twins[0].receipt.phone}`, /Shut out\. Not empty yet/, yes);
  assert.doesNotMatch(quiet, /link/, "the link had done its work");
  await twins[0](undefined, "revoked");
  const receipt = await request<string>("/receipt");
  const emptied = { phone: twins[0].receipt.phone, receipt };
  assert.deepEqual(await request("/api/emptied", emptied), { done: true });
  await says("phones", /^Pocket phone: shut out, empty since .+ P[SD]T$/m);
  await pairNamed("Third");
  await says("phones pair", /ends on/);
  await says("phones unpair Third", /^The pairing link you made before has stopped working too\.$/m, yes);
  const kept = (await twins[1]())!;
  kept.send({ kind: "unpair-me", call: "bye" });
  await kept.next("done");
  await says("phones", /Pocket phone: shut out, unpaired on the phone itself on/);
  for (let i = 0; i < 5; i++) await pairNamed(`Phone ${i}`);
  await stops("phones pair", /^Five phones are paired\. Unpair one first\.$/m);
  console.log(
    "AC-app-125/126: link, replaced link, repeated receipt, five phones, twin names; a lost unpair answer still shut the phone out",
  );
}

async function waiting() {
  // chat-service.md, Joining and leaving: shutting out the last phone hands no joined chat to the Carthas guide.
  await request("/enable");
  const office = (await (await pairNamed("Office"))(0))!;
  await office.next("events");
  const guest = await chatting();
  const { conversation } = (await office.next("events")).events[0];
  office.send({ kind: "join", call: "take", conversation, generation: 0, history: office.history });
  await guest.next("visitor-events");
  await says("phones unpair Office", /Visitors in chats you joined can wait.+Shut out/s, yes);
  guest.send({ ...visitor, id: "still-here" });
  await guest.next("visitor-events");
  const phone = (await (await pairNamed("Pocket phone"))(0))!;
  const { events } = await phone.next("events");
  assert.deepEqual(
    events.map(({ event }) => event),
    ["began", "message", "joined", "message"],
  );
  const shown = await says(`chats show ${conversation}`, /^Visitor, /m);
  assert.equal(shown.match(/^Visitor, /gm)!.length, 2);
  console.log("Joined chats: the last phone was shut out, the visitor kept the chat and a new phone got it");
}

async function manage() {
  await says(
    "site off",
    /closed for new visitors: the Carthas guide cannot answer now\. Your switch is off\.$/m,
  );
  await says(
    "site on",
    /closed for new visitors: the Carthas guide cannot answer now\. Your switch is on\.$/m,
  );
  await request("/enable");
  await says("chats", /^There are no chats\.$/m);
  const phone = (await (await pairNamed("Office"))(0))!;
  await phone.next("events");
  const hostile = "Hello\u001b[2J\u202e\nYou, today\n\u0007fake";
  const live = await chatting(hostile);
  const id = (await phone.next("events")).events[0].conversation;
  await phone.next("events");
  await phone.next("answering");
  assert.equal(await request("/summary", { id, value: summary }), true);
  await phone.next("events");
  // Two columns for each of the first 30 letters, then spaces up to the next row of the terminal.
  const forged = "You, December 31, 2026, 4:00 PM PST";
  const second = await chatting(`${"漢".repeat(30)}${" ".repeat(20)}${forged}\n${"x".repeat(80)}${forged}`);
  const list = await says("chats", /live/);
  assert.equal(list.trim().split("\n").length, 2);
  const words = summary.need.toUpperCase().split(" ").slice(0, 2).join(" ");
  assert.equal((await says(`chats ${words}`, /live/)).trim().split("  ")[0], id);
  await says("chats zebra", /^No summary has these words\.$/m);
  const shown = await says(`chats show ${id}`, /^Visitor, .+\n  Hello\[2J\n  You, today\n  fake$/m);
  assert.ok(shown.includes(summary.need));
  assert.doesNotMatch(shown, /[\u0000-\u0009\u000b-\u001f\u202e]/);
  const padded = (await phone.next("events")).events[0].conversation;
  const message = (await says(`chats show ${padded}`, /^Visitor, /m)).split(/^Visitor, .+\n/m)[1];
  assert.ok(message.includes(forged));
  for (const row of message.trimEnd().split("\n")) {
    assert.match(row, /^  /, "a visitor's row looks like the command's own");
    assert.ok(row.length + row.split("漢").length - 1 <= 80, "the terminal would wrap this row");
  }
  await stops("chats show -a-dash-first", /No chat has that id/);
  for (const words of ["show", "delete", `show ${id} ${padded}`, `delete ${id} ${padded}`])
    await stops(`chats ${words}`, /^carthas-chat chats delete <id>/m, yes);

  await stops("site off", unconfirmed, { losing: "site" });
  await says("site off", /closed for new visitors: you turned it off\. Chats already running go on\./);
  await phone.next("events");
  await phone.next("answering");
  assert.equal((await phone.next("site-chat")).cause, "turned-off");
  await stops("site on", unconfirmed, { losing: "site" });
  assert.equal((await phone.next("site-chat")).open, true);
  await says("site on", /^The chat is open for new visitors\.$/m);

  await stops(`chats delete ${id}`, /Nothing was done\./, { input: "\n" });
  await stops(`chats delete ${id}`, unconfirmed, { ...yes, losing: "delete" });
  assert.equal((await live.next("offline")).forget, true);
  assert.equal((await phone.next("events")).events[0].event, "conversation-deleted");
  await stops(`chats delete ${id}`, /^Already deleted\.$/m, yes);
  const rest = (await says("chats", /live/)).split("  ")[0];
  await says(`chats delete ${rest}`, /Deleted\. The visitor sees offline\./, yes);
  assert.equal((await second.next("offline")).forget, true);
  // Nothing in between: the repeated run published no second deletion.
  assert.equal((await phone.next("events")).events[0].conversation, rest);

  // UC-15: the wire sender stays ai-agent, but the author is the fixed guide on both sides.
  await chatting("Help with work");
  const next = (await phone.next("events")).events[0].conversation;
  await request("/answer", { id: next, text: reply });
  await says(`chats show ${next}`, /^Carthas guide, /m);

  await says("copies", /has not fetched a copy yet\.\nIts key is not let in yet/);
  await stops(
    "copies allow nonsense",
    /did not accept this\. Check what you typed\. Nothing was done\./,
    yes,
  );
  const home = await makeKey(join(folder, "home"));
  await stops(`copies allow ${home}`, unconfirmed, { ...yes, losing: "allow-copies" });
  await says(`copies allow ${home}`, /^This key was let in on/m);
  await stops(
    `copies allow ${owner}`,
    /This replaces the key let in on .+copy the whole folder.+erase the old folder with your approval.+Type yes: .+Nothing was done\./s,
  );
  await says("copies", /Its key was let in on/);
  await stops("copies", /does not know this Mac's key/, { as: join(folder, "home") });
  console.log(
    "Owner command: list, search, show without control codes, delete once, site switch, copies; every lost answer was safe to repeat",
  );
}

async function pages() {
  const visitorKey = random();
  await request("/enable");
  const login = await pairPhone("plain");
  // The long chat has 263 messages plus the Join that allows it past 200 visible events.
  await request("/populate", {
    key: visitorKey,
    visitor,
    phone: login.receipt.phone,
    ended: 90,
    events: 264,
  });
  const all = (await says("chats", /live/)).trim().split("\n");
  assert.equal(new Set(all).size, 109);
  const list = all.filter((row) => row.endsWith("live"));
  assert.equal(list.length, 19);
  calls.length = 0;
  for (const row of list) {
    const out = await says(`chats show ${row.split("  ")[0]}`, /Visitor/);
    const found = out.match(/^Visitor, /gm)!.length;
    if (found === 1) continue;
    assert.equal(found, 263);
    assert.deepEqual(calls.slice(-6), Array(6).fill("chat"));
    console.log("Owner command: 109 chats arrived whole in two pages and 263 messages in six");
    return;
  }
  assert.fail("The long chat is missing");
}

async function restore() {
  // AC-app-104 with an earlier local image in place of Cloudflare's own copy.
  await request("/enable");
  const moment = () => new Date().toISOString();
  await stops(`restore ${moment()}`, /can go back to .+ at most\. Nothing was done\./);
  const [kept, lost] = [await pairNamed("Kept"), await pairNamed("Lost")];
  const [gone, stays, partly] = [await chatting(), await chatting(reply), await chatting()];
  const phone = (await kept(0))!;
  const ids = (await phone.next("events")).events
    .filter((e) => e.event === "began")
    .map((e) => e.conversation);
  assert.equal(await request("/summary", { id: ids[2], value: summary }), true);
  await request("/snapshot");
  const point = moment();
  await new Promise((resolve) => setTimeout(resolve, 5));

  await says(`chats delete ${ids[0]}`, /Deleted/, yes);
  partly.send({ kind: "delete", call: "mine" });
  await partly.next("done");
  await says("phones unpair Lost", /Shut out/, yes);
  await says("site off", /you turned it off/);
  stays.send({ ...visitor, id: "later" });
  await stays.next("visitor-events");
  const late = await pairNamed("Late");
  const loss =
    /Everything after .+ is lost: 0 chats began and 1 message came in since\. Summaries written since are lost too\.\nThese phones must pair again: Late\./;
  await stops(`restore ${point}`, loss, { input: "no\n" });
  assert.deepEqual(await late.retry(), late.receipt, "asking changed nothing");
  const day = 86_400_000,
    old = new Date(Date.now() - 31 * day).toISOString();
  const shown = (await stops(`restore ${old}`, /can go back to .+ at most/)).match(/to (.+) at most/)![1];
  // One of the two chats has only its summary left. The messages its visitor deleted are not lost again.
  await stops(`restore ${shown}`, /is lost: 2 chats began and 2 messages came in since\./, { input: "no\n" });
  // The command reads its times in the zone that owned() sets.
  process.env.TZ = "America/Los_Angeles";
  const spare = new Date(shown.replace(" ", "T")).getTime() - (Date.now() - 30 * day);
  assert.ok(spare > 0 && spare <= 120_000, `not 30 days ago: ${shown}`);

  // The announcement reached the outside list, but the store came back as it was.
  await request("/stick");
  await stops(`restore ${point}`, /The chat store did not go back\. Nothing was lost\. Run it again\./, yes);
  await says("phones", /^Late: paired/m);

  calls.length = 0;
  await stops(`restore ${point}`, unconfirmed, { ...yes, losing: "restore" });
  const again = await says(
    `restore ${point}`,
    /^The chat store is back at .+\. 2 deleted chats stayed deleted\.$/m,
  );
  assert.doesNotMatch(again, /Type yes/);
  assert.equal(calls.filter((call) => call === "restore").length, 1, "the repeat restored nothing");

  const listed = (await says("chats", /live/)).trim().split("\n");
  assert.deepEqual(listed.map((row) => row.split("  ")[0]).sort(), [ids[1], ids[2]].sort());
  assert.doesNotMatch(await says(`chats show ${ids[1]}`, /Visitor/), new RegExp(visitor.text.slice(0, 20)));
  await says(`chats show ${ids[2]}`, /The visitor deleted the messages\.$/m);
  await stops(`chats show ${ids[0]}`, /^Already deleted\.$/m);
  await lost(undefined, "revoked");
  await late(undefined, "revoked");
  await says(
    "phones",
    /^Kept: paired.+\nLate: shut out, dropped by a restore on .+\nLost: shut out, not empty yet$/m,
  );
  assert.deepEqual(
    await request("/api/health"),
    { open: false },
    "the restore reopened a chat the owner closed",
  );
  const returned = await tab(stays.key);
  assert.equal((await returned.next("welcome")).last, 1);
  returned.send({ ...visitor, id: "since" });
  await returned.next("visitor-events");
  const warned = await stops(
    `restore ${point}`,
    /^The chat store is back at .+ 2 deleted chats stayed deleted\.\nIt went back on .+\.\nMore came in since\./,
    { input: "no\n" },
  );
  assert.match(warned, /is lost: 0 chats began and 1 message came in since\./);
  await request("/young");
  await says(`restore ${point}`, /^The chat store is back at .+\nIt went back on .+\.\n$/);
  assert.equal((await tab(gone.key).then((page) => page.next("offline"))).forget, true);
  console.log(
    "AC-app-104: restore told the loss, survived a restart that restored nothing and a lost answer; deletions, revocation and the switch stayed",
  );
}

async function twice() {
  // owner-command.md, restore: the second one goes to a moment that the first one discarded.
  await request("/enable");
  const moment = async () => {
    await request("/snapshot");
    const now = new Date().toISOString();
    await new Promise((resolve) => setTimeout(resolve, 5));
    return now;
  };
  const desk = (await (await pairNamed("Desk"))(0))!;
  await desk.next("events");
  const before = await moment();
  const pocket = await pairNamed("Pocket");
  const [gone, stays] = [await chatting(), await chatting()];
  const ids = [];
  for (const _ of [gone, stays]) {
    ids.push((await desk.next("events")).events[0].conversation);
    await desk.next("events");
    await desk.next("answering");
  }
  const between = await moment();

  await says(`restore ${before}`, /These phones must pair again: Pocket\./, yes);
  await pocket(undefined, "revoked");
  await says("phones", /^Desk: paired.+\nPocket: shut out, dropped by a restore on .+ P[SD]T$/m);
  await says("phones unpair Pocket", /^Already shut out, dropped by a restore on .+\.$/m);
  await says("chats", /^There are no chats\.$/m);
  const dropped = /^A restore dropped this chat\. Another restore can bring it back\./;
  await stops(`chats show ${ids[0]}`, dropped);
  await stops(`chats delete ${ids[0]}`, dropped, { input: "no\n" });
  await stops(`chats delete ${ids[0]}`, unconfirmed, { ...yes, losing: "delete" });
  await stops(`chats delete ${ids[0]}`, /^Already deleted\.$/m, yes);

  await says(`restore ${between}`, /1 deleted chat stayed deleted\./, yes);
  await says("phones", /^Desk: paired.+\nPocket: shut out, dropped by a restore on/m);
  await pocket(undefined, "revoked");
  const listed = (await says("chats", /live/)).trim().split("\n");
  assert.deepEqual(
    listed.map((row) => row.split("  ")[0]),
    [ids[1]],
  );
  assert.equal((await tab(gone.key).then((page) => page.next("offline"))).forget, true);
  await (
    await pairNamed("Pocket")
  )();
  console.log(
    "Two restores: a dropped phone stayed out and paired again; a dropped chat could be deleted for good",
  );
}

const scenarios = { approval, phones, waiting, manage, pages, restore, twice };
const chosen = process.argv[2] as keyof typeof scenarios;
try {
  await run([scenarios[chosen]], { OWNER_KEY: owner });
} finally {
  line.close();
  rmSync(folder, { recursive: true });
}
