import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { once, EventEmitter } from "node:events";
import {
  Miniflare,
  convertV4MiniflareOptions,
} from "../.tools/wrangler/node_modules/miniflare/dist/src/index.js";
import { buildSync } from "../.tools/wrangler/node_modules/esbuild/lib/main.js";
import { createRequire } from "node:module";
import { request as http, type IncomingMessage } from "node:http";
import type { EventsFrame, Frame } from "../chat/generated/message_format.ts";
import { decode } from "../chat/generated/message_format.ts";
import { site } from "../worker/pairing.ts";
import { random, encode, fingerprint, bytes } from "../worker/keys.ts";
import { hello, visitor, reply, summary } from "./store-fixture.ts";

// Use the WebSocket client already pinned by Wrangler: Node's global client
// cannot set a browser Origin or inspect the upgrade response headers.
interface Connection extends EventEmitter {
  readyState: number;
  send(text: string): void;
  close(code?: number): void;
  terminate(): void;
}
const WebSocket: { new (url: URL, options: { origin: string }): Connection; OPEN: number; CLOSED: number } =
  createRequire(import.meta.url)("../.tools/wrangler/node_modules/ws");
const script = buildSync({
  entryPoints: ["checks/worker/service.ts"],
  bundle: true,
  format: "esm",
  write: false,
  external: ["cloudflare:workers"],
}).outputFiles[0].text;
const binding = (className: string) => ({ className, useSQLite: true });
const options = {
  host: "127.0.0.1",
  port: 0,
  logRequests: false,
  cf: false,
  workers: [
    {
      name: "local",
      script,
      modules: true,
      compatibilityDate: JSON.parse(readFileSync("worker/chat.jsonc", "utf8")).compatibility_date,
      bindings: { SENDER_SECRET: random() },
      durableObjects: {
        CHAT: binding("TestChat"),
        OUTSIDE: binding("TestOutside"),
        TEST_CHAT: binding("TestChat"),
        TEST_OUTSIDE: binding("TestOutside"),
      },
    },
  ],
};
let mf: Miniflare;
const clients = new Set<Connection>();
async function request<T = unknown>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(
    new URL(path, await mf.ready),
    body ? { method: "POST", body: JSON.stringify(body) } : {},
  );
  assert.equal(res.status, 200, path);
  if (path.startsWith("/api/")) {
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.equal(res.headers.get("set-cookie"), null);
  }
  return (await res.json()) as T;
}
async function connect(role: "phone" | "chat") {
  const url = new URL(`/api/${role}`, await mf.ready);
  url.protocol = "ws:";
  const client = new WebSocket(url, { origin: site });
  clients.add(client);
  const queue: Frame[] = [];
  client.on("upgrade", (res: IncomingMessage) => {
    assert.equal(res.headers["cache-control"], "no-store");
    assert.equal(res.headers["set-cookie"], undefined);
  });
  client.on("message", (data: Buffer) => {
    const result = decode(data.toString(), role === "chat" ? "service-to-visitor" : "service-to-phone");
    assert.equal(result.verdict, "ok");
    queue.push(result.frame);
  });
  await once(client, "open");
  return {
    send(frame: unknown) {
      client.send(JSON.stringify(frame));
    },
    async next<K extends Frame["kind"]>(kind: K) {
      while (!queue.length) {
        assert.equal(client.readyState, WebSocket.OPEN, `closed before ${kind}`);
        try {
          await once(client, "message", { signal: AbortSignal.timeout(5000) });
        } catch (cause) {
          throw Error(`${role} did not receive ${kind}; state ${client.readyState}`, { cause });
        }
      }
      const frame = queue.shift()!;
      assert.equal(frame.kind, kind);
      return frame as Extract<Frame, { kind: K }>;
    },
    close() {
      client.close(1000);
    },
    async closed() {
      if (client.readyState !== WebSocket.CLOSED)
        try {
          await once(client, "close", { signal: AbortSignal.timeout(5000) });
        } catch (cause) {
          throw Error(`${role} did not close`, { cause });
        }
      assert.equal(queue.length, 0, "a closed connection still received a frame");
    },
  };
}
async function identity() {
  return crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
}
type CryptoKeyPair = Awaited<ReturnType<typeof identity>>;
const keyBytes = async (keys: CryptoKeyPair) => encode(await crypto.subtle.exportKey("raw", keys.publicKey));
const sign = async (keys: CryptoKeyPair, payload: unknown[]) =>
  encode(
    await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      keys.privateKey,
      bytes(JSON.stringify(payload)),
    ),
  );
async function candidate(code: string) {
  const keys = await identity();
  const device = {
    installation: random(),
    signing: await keyBytes(keys),
    alert: await keyBytes(await identity()),
    service: "apple",
    address: random(),
    name: "Office",
    app: "1",
  };
  const proof = async (details = device) => {
    const { challenge } = await request<{ challenge: string }>("/api/pair", { challenge: true });
    const signature = await sign(keys, [challenge, site, await fingerprint(code), ...Object.values(details)]);
    return { code, challenge, ...details, signature };
  };
  return { proof, keys, device };
}
async function pairPhone(mode: "ordinary" | "race" | "replacement" = "ordinary") {
  const { code } = await request<{ code: string }>("/link");
  const candidates = await Promise.all([candidate(code), ...(mode === "race" ? [candidate(code)] : [])]);
  const attempts = await Promise.all(candidates.map((c) => c.proof()));
  const results = await Promise.all(
    attempts.map((body) => request<{ phone: string; history: string }>("/api/pair", body)),
  );
  const winner = results.findIndex((result) => result.phone);
  assert.ok(winner >= 0, "pairing with fresh proof");
  if (mode === "race") assert.deepEqual(results[1 - winner], { error: "code" });
  const { keys, device, proof } = candidates[winner],
    receipt = results[winner];
  const retry = async () => request("/api/pair", await proof());
  if (mode === "ordinary") {
    assert.deepEqual(await request("/api/pair", attempts[winner]), { error: "code" });
    assert.deepEqual(await request("/api/pair", await proof({ ...device, address: random() })), {
      error: "code",
    });
  }
  assert.deepEqual(await retry(), receipt);
  const login = async (after?: number, restore?: string) => {
    const session = await connect("phone");
    const { random: nonce } = await session.next("challenge");
    const signature = await sign(keys, [nonce, site, receipt.phone]);
    session.send({
      kind: "hello-phone",
      v: 1,
      phone: receipt.phone,
      app: device.app,
      signature,
      history: receipt.history,
      after,
    });
    if (restore === "revoked") {
      await session.closed();
      return;
    }
    const ready = await session.next("ready");
    if (restore === "expired") assert.notEqual(ready.history, receipt.history);
    else assert.equal(ready.history, restore ?? receipt.history);
    const status = await session.next("site-chat");
    return { ...session, ...ready, status };
  };
  return Object.assign(login, { retry, receipt });
}
async function tab(key: string, after = 0, history?: string) {
  const session = await connect("chat");
  session.send({ ...hello, key, after, history });
  return session;
}

async function exercise() {
  // AC-app-107/113/114: a welcome and its local event numbers disclose no other chat.
  assert.deepEqual(await request("/api/health"), { open: false });
  const foreign = await fetch(new URL("/api/chat", await mf.ready), {
    headers: { origin: "https://example.invalid" },
  });
  assert.equal(foreign.status, 403);
  assert.equal(foreign.headers.get("cache-control"), "no-store");
  await request("/enable");
  assert.deepEqual(await request("/api/health"), { open: true });
  const malformed = await connect("chat");
  malformed.send({ ...hello, key: "short" });
  await malformed.closed();
  const login = await pairPhone(),
    second = await pairPhone();
  const key = random(),
    a = await tab(key),
    b = await tab(random());
  const greeting = await a.next("welcome");
  assert.equal(greeting.last, 0);
  assert.notEqual((await b.next("welcome")).history, greeting.history);
  a.send(visitor);
  const first = await a.next("visitor-events");
  assert.equal(first.items[0].message!.n, 1);
  assert.equal(first.items[0].message!.text, visitor.text);
  a.send(visitor);
  assert.deepEqual(await a.next("visitor-events"), first);
  b.send({ ...visitor, text: reply });
  const other = await b.next("visitor-events");
  assert.equal(other.items.length, 1);
  assert.equal(other.items[0].message!.text, reply);
  assert.equal(other.items[0].n, 1);
  const copy = await tab(key, 1, "wrong-history");
  assert.deepEqual(await copy.next("welcome"), { ...greeting, last: 1, waiting: true });
  assert.deepEqual(await copy.next("visitor-events"), first);
  const resumed = await tab(key, 1, greeting.history);
  await resumed.next("welcome");
  assert.deepEqual((await resumed.next("visitor-events")).items, []);
  console.log(
    "AC-app-107/113: closed before funding; foreign origin and malformed greeting refused; two isolated chats, duplicate, wrong-history replay and cursor resume passed",
  );
  const phone = await login(0);
  assert.ok(phone);
  const { history } = phone;
  const page = await phone.next("events");
  assert.deepEqual(
    page.events.map((e) => e.n),
    [1, 2, 3, 4],
  );
  const id = page.events[0].conversation;
  const join = { kind: "join", call: "take", conversation: id, generation: 0, history };
  phone.send(join);
  assert.equal((await phone.next("events")).events[0].event, "joined");
  assert.equal((await phone.next("answering")).generation, 1);
  await phone.next("done");
  for (const t of [a, copy, resumed])
    assert.deepEqual((await t.next("visitor-events")).items, [{ event: "joined", n: 2 }]);
  phone.send({ ...join, kind: "leave", call: "stale" });
  assert.equal((await phone.next("refused")).why, "not-joined");
  phone.send({ kind: "search-messages", history, call: "older", query: "forms" });
  assert.deepEqual(
    (await phone.next("message-matches")).hits.map((h) => h.conversation),
    [id],
  );
  phone.send({
    kind: "search-messages",
    history,
    call: "expired",
    query: "forms",
    before: "invalid",
    snapshot: 1,
  });
  assert.equal((await phone.next("refused")).why, "too-old");
  assert.equal(await request("/summary", { id, value: summary }), true);
  assert.equal((await phone.next("events")).events[0].event, "summary");
  await request("/snapshot");
  const mark = {
    kind: "mark",
    call: "set",
    conversation: id,
    as: "replied",
    at: summary.written_at,
    history,
    version: 1,
  };
  phone.send(mark);
  assert.equal((await phone.next("events")).events[0].summary!.version, 2);
  const acceptedMark = await phone.next("done");
  assert.equal(acceptedMark.n, 7);
  const backup = await second(5);
  assert.ok(backup);
  assert.deepEqual(
    (await backup.next("events")).events.map((e) => e.event),
    ["summary", "replied"],
  );
  backup.send({ ...mark, call: "clear", version: 2, replied: false });
  for (const reader of [phone, backup]) {
    const s = (await reader.next("events")).events[0].summary!;
    assert.equal(s.version, 3);
    assert.equal(s.replied_at, undefined);
  }
  await backup.next("done");
  phone.send(mark);
  assert.deepEqual(await phone.next("done"), acceptedMark);
  backup.send({ kind: "unpair-me", call: "leave-phone" });
  await backup.next("done");
  await backup.closed();
  phone.send({ ...mark, call: "open", as: "opened", version: 3 });
  assert.equal((await phone.next("events")).events[0].event, "opened");
  await phone.next("done");
  console.log(
    "AC-app-103/107/111/125/126: two fresh key pairs; unchanged receipt; replay and changed destination refused; stale Leave refused; paired search; clear reached both phones; unpair closed the socket",
  );
  phone.send({ kind: "open-site-chat", call: "stop", open: false });
  assert.equal((await phone.next("site-chat")).cause, "turned-off");
  await phone.next("done");
  const refused = await tab(random());
  assert.equal((await refused.next("offline")).forget, false);
  b.send({ ...visitor, id: "m2" });
  assert.equal((await b.next("visitor-events")).items[0].n, 2);
  await phone.next("events");
  await phone.next("answering");
  const erase = { kind: "delete", call: "erase" };
  a.send(erase);
  for (const t of [a, copy, resumed])
    assert.deepEqual(await t.next("done"), { kind: "done", call: erase.call });
  assert.equal((await phone.next("events")).events[0].event, "messages-deleted");
  phone.send(mark);
  assert.deepEqual(await phone.next("done"), acceptedMark);
  const returning = await login(5);
  assert.ok(returning);
  assert.deepEqual(
    (await returning.next("events")).events.filter((e) => e.conversation === id).map((e) => e.event),
    ["replied", "opened", "messages-deleted"],
  );
  const retry = await tab(key);
  retry.send(erase);
  assert.equal((await retry.next("done")).call, erase.call);
  phone.send({ kind: "delete-conversation", conversation: id, call: "remove" });
  assert.equal((await phone.next("events")).events[0].event, "conversation-deleted");
  const summaryReceipt = await phone.next("done");
  phone.send({ kind: "delete-conversation", conversation: page.events[2].conversation, call: "owner" });
  assert.equal((await b.next("offline")).forget, true);
  await phone.next("events");
  const ownerReceipt = await phone.next("done");
  const reload = await login(0);
  assert.ok(reload);
  const replay = (await reload.next("events")).events;
  assert.equal(
    replay.some((e) => e.message || e.summary || e.event === "opened"),
    false,
  );
  reload.send({ kind: "load-conversations", call: "snapshot" });
  assert.deepEqual((await reload.next("conversations")).conversations, []);
  const newHistory = await request<string>("/rollback");
  assert.notEqual(history, newHistory);
  await second(undefined, "revoked");
  const restored = await login(undefined, newHistory);
  assert.ok(restored);
  restored.send({ kind: "load-conversations", call: "restored" });
  assert.deepEqual((await restored.next("conversations")).conversations, []);
  for (const [conversation, receipt] of [
    [id, summaryReceipt],
    [page.events[2].conversation, ownerReceipt],
  ] as const) {
    restored.send({ kind: "delete-conversation", conversation, call: receipt.call });
    assert.deepEqual(await restored.next("done"), receipt);
  }
  const retried = await tab(key);
  retried.send(erase);
  assert.equal((await retried.next("done")).call, erase.call);
  console.log(
    "AC-app-104: earlier local KV image, separate outside object, new history, no chats restored, revoked phone refused, original receipt retained",
  );
  console.log(
    "AC-app-116/127/137: manual stop kept live turns; visitor receipt in three tabs plus retry, one notice; opened and original mark receipt survived erasure until owner removal; owner forget; empty snapshot and no replayed content",
  );
}

async function replacement() {
  // AC-UC-17-b-02 and AC-app-125/126: neither a missing phone nor rollback is Leave.
  await request("/enable");
  const first = await pairPhone("race"),
    key = random(),
    a = await tab(key);
  await a.next("welcome");
  a.send(visitor);
  await a.next("visitor-events");
  const phone = await first(0);
  assert.ok(phone);
  const id = (await phone.next("events")).events[0].conversation;
  phone.send({ kind: "join", call: "take", conversation: id, history: phone.history, generation: 0 });
  await phone.next("events");
  await phone.next("answering");
  await phone.next("done");
  await a.next("visitor-events");
  await request("/snapshot");
  phone.send({ kind: "unpair-me", call: "lost" });
  await phone.next("done");
  await phone.closed();
  assert.deepEqual(await first.retry(), { error: "code" });
  a.close();
  await a.closed();
  const back = await tab(key);
  assert.equal((await back.next("welcome")).answered_by, "answerer");
  await back.next("visitor-events");
  back.send({ ...visitor, id: "again" });
  await back.next("visitor-events");
  const history = await request<string>("/rollback");
  await first(undefined, "revoked");
  assert.deepEqual(await first.retry(), { error: "code" });
  const replacement = await pairPhone("replacement"),
    reader = await replacement();
  assert.ok(reader);
  assert.equal(reader.history, history);
  reader.send({ kind: "load-conversations", call: "list" });
  const [chat] = (await reader.next("conversations")).conversations;
  assert.equal(chat.answered_by, "answerer");
  assert.equal(chat.waiting, true);
  assert.equal(chat.status, "live");
  const visitorTab = await tab(key);
  await visitorTab.next("welcome");
  await visitorTab.next("visitor-events");
  const leave = { kind: "leave", conversation: id, generation: 1, history, call: "release" };
  reader.send(leave);
  reader.send({ ...leave, call: "second" });
  assert.equal((await reader.next("events")).events[0].event, "left");
  assert.equal((await reader.next("answering")).generation, 2);
  await reader.next("done");
  assert.equal((await reader.next("refused")).why, "not-joined");
  await visitorTab.next("visitor-events");
  assert.deepEqual(await request("/answer", { id, text: reply }), [true, false]);
  assert.equal((await visitorTab.next("visitor-events")).items[0].message!.text, reply);
  await reader.next("events");
  await reader.next("answering");
  reader.send({ ...leave, kind: "join", call: "rejoin", generation: 2 });
  await reader.next("events");
  await reader.next("answering");
  await reader.next("done");
  await visitorTab.next("visitor-events");
  visitorTab.send({ ...visitor, id: "pending" });
  await visitorTab.next("visitor-events");
  await reader.next("events");
  await reader.next("answering");
  await request("/cap", id);
  reader.send({ ...leave, generation: 3, call: "unavailable" });
  await visitorTab.next("visitor-events");
  assert.equal((await visitorTab.next("offline")).forget, false);
  console.log(
    "AC-UC-17-b-02/125/126: one pairing winner; fresh retries refused after unpair and restore; pending Join survived close, reopen and restore; replacement Leave once, one AI commit, capped Leave offline",
  );
}

async function returning() {
  // AC-app-104/116/137: an old local copy must be discarded, not appended to.
  await request("/enable");
  const login = await pairPhone(),
    a = await tab(random()),
    b = await tab(random());
  for (const t of [a, b]) {
    await t.next("welcome");
    t.send(visitor);
    await t.next("visitor-events");
  }
  const phone = await login(0);
  assert.ok(phone);
  const rows = (await phone.next("events")).events;
  const [keep, remove] = [rows[0].conversation, rows[2].conversation];
  await request("/summary", { id: keep, value: summary });
  await phone.next("events");
  a.send({ kind: "delete", call: "clear" });
  await a.next("done");
  const deletion = (await phone.next("events")).events[0];
  assert.equal(deletion.event, "messages-deleted");
  await request("/expire");
  const refresh = await login(deletion.n - 1, "expired");
  assert.ok(refresh);
  refresh.send({ kind: "load-conversations", call: "reload" });
  const list = (await refresh.next("conversations")).conversations;
  assert.equal(list.find((c) => c.id === keep)?.messages_kept, "deleted");
  assert.equal(list.find((c) => c.id === keep)?.summary?.need, summary.need);
  const covered = await login(deletion.n);
  assert.ok(covered);
  assert.deepEqual((await covered.next("events")).events, []);
  phone.send({ kind: "delete-conversation", conversation: remove, call: "erase" });
  const erased = (await phone.next("events")).events[0];
  assert.equal(erased.event, "conversation-deleted");
  await phone.next("done");
  await request("/expire");
  const again = await login(erased.n - 1, "expired");
  assert.ok(again);
  again.send({ kind: "load-conversations", call: "fresh" });
  assert.deepEqual(
    (await again.next("conversations")).conversations.map((c) => c.id),
    [keep],
  );
  console.log(
    "AC-app-104/116/137: both expired deletion scopes required new snapshots, the covered cursor resumed; owner receipts also matched after rollback",
  );
}

async function diagnostics() {
  // AC-app-114: use a failed lookup and an unreadable retained message, not a fabricated log record.
  await request("/enable");
  const login = await pairPhone(),
    phone = await login();
  assert.ok(phone);
  const a = await tab(random());
  await a.next("welcome");
  a.send(visitor);
  await a.next("visitor-events");
  await phone.next("events");
  await phone.next("events");
  await phone.next("answering");
  await request("/fail");
  const b = await tab(random());
  assert.deepEqual(await b.next("offline"), { kind: "offline", forget: false });
  phone.send({
    kind: "search-messages",
    call: "private-call",
    query: "private-query-marker",
    history: phone.history,
  });
  assert.equal((await phone.next("refused")).why, "too-old");
  const logs = await request<string[][]>("/diagnostics");
  const records = logs.map((line) => {
    assert.equal(line.length, 1);
    return JSON.parse(line[0]);
  });
  assert.deepEqual(
    records.map((record) => record.operation),
    ["store", "search"],
  );
  for (const record of records) {
    assert.deepEqual(Object.keys(record).sort(), ["at", "id", "operation"]);
    assert.ok(Number.isSafeInteger(record.at) && record.at > 0);
    assert.match(record.id, /^[\w-]{43}$/);
  }
  assert.ok(!JSON.stringify(logs).includes("private-") && !JSON.stringify(logs).includes(visitor.text));
  console.log(
    "AC-app-114: captured two failure records with only operation, internal id and time; no words, query, call id or exception text",
  );
}

async function contention() {
  // AC-app-123: one remaining first-answer-plus-summary provision during rollback.
  await request("/enable");
  const login = await pairPhone();
  await request("/snapshot");
  const result = await request<{
    first: boolean;
    second: boolean;
    history: string;
    held: number;
    status: string;
    retry: boolean;
    next: boolean;
  }>("/race");
  assert.notEqual(result.history, login.receipt.history);
  assert.deepEqual(
    await login.retry(),
    { error: "code" },
    "a surviving installation cannot revive a consumed link on rollback",
  );
  assert.notEqual(result.first, result.second);
  assert.equal(result.held, 6_604_800);
  assert.equal(result.status, "limit");
  assert.equal(result.retry, false);
  assert.equal(result.next, false);
  console.log(
    "AC-app-123: one winning reservation in a rollback race, 6,604,800 held, zero headroom; duplicate and next authorization refused",
  );
}

async function paging() {
  // AC-app-105/127: both streams cross two page boundaries; admission changes without a switch request.
  await request("/enable");
  const key = random();
  await request("/populate", { key, visitor });
  const login = await pairPhone(),
    phone = await login(0);
  assert.ok(phone);
  const reader = await tab(key);
  const welcome = await reader.next("welcome");
  assert.equal(welcome.last, 263);
  // AC-app-105: hold a pairing upload inside the same object during paging.
  const body = JSON.stringify({ challenge: true });
  const upload = http(new URL("/api/pair", await mf.ready), {
    method: "POST",
    headers: { "Content-Length": Buffer.byteLength(body), "x-test-upload": "pause" },
  });
  const finished = once(upload, "response");
  upload.write(body.slice(0, 1));
  try {
    const started = await fetch(new URL("/uploading", await mf.ready), { signal: AbortSignal.timeout(5000) });
    assert.equal(started.status, 200);
    await started.json();
    const initial = await phone.next("events"),
      visible = await reader.next("visitor-events");
    assert.equal(initial.more, true);
    assert.equal(visible.more, true);
    assert.equal(initial.events.length, 100);
    assert.equal(visible.items.length, 100);
    const ns = initial.events.map((e) => e.n),
      local = visible.items.map((e) => e.n);
    // With continuations held, an unrelated read must finish before page two.
    phone.send({ kind: "load-conversations", call: "between" });
    assert.equal((await phone.next("conversations")).conversations.length, 19);
    const observer = await tab(key, welcome.last, welcome.history);
    await observer.next("welcome");
    assert.deepEqual((await observer.next("visitor-events")).items, []);
    reader.send({ ...visitor, id: "during-replay" });
    assert.equal((await observer.next("visitor-events")).items[0].n, 264);
    await request("/resume");
    for (const length of [100, 100, 1]) {
      const frame: EventsFrame = await phone.next("events");
      assert.equal(frame.events.length, length);
      ns.push(...frame.events.map((e) => e.n));
      assert.equal(frame.more, length === 100);
    }
    for (const length of [100, 64]) {
      const frame = await reader.next("visitor-events");
      assert.equal(frame.items.length, length);
      local.push(...frame.items.map((e) => e.n));
      assert.equal(frame.more, length === 100);
    }
    assert.deepEqual(
      ns,
      Array.from({ length: 301 }, (_, i) => i + 1),
    );
    assert.deepEqual(local, ns.slice(0, 264));
  } finally {
    upload.end(body.slice(1));
    const [paired] = (await finished) as [IncomingMessage];
    assert.equal(paired.statusCode, 200);
    paired.resume();
  }
  const last = await tab(random());
  await last.next("welcome");
  last.send(visitor);
  await last.next("visitor-events");
  await phone.next("events");
  await phone.next("events");
  await phone.next("answering");
  assert.equal((await phone.next("site-chat")).cause, "limit");
  last.close();
  await last.closed();
  assert.equal((await phone.next("events")).events[0].event, "ended");
  assert.equal((await phone.next("site-chat")).open, true);
  console.log(
    "AC-app-105/127: 300 prior events plus one interleaved send, 264 ordered local events and a read before page two during a paused pairing upload; admission closed at chat 20 and reopened on end",
  );
}
for (const scenario of [exercise, replacement, returning, diagnostics, contention, paging]) {
  mf = new Miniflare(convertV4MiniflareOptions(options));
  try {
    await scenario();
  } finally {
    for (const client of clients) client.terminate();
    clients.clear();
    await mf.dispose();
  }
}
