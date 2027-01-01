// AC-app-103. The allowed actions and seven postconditions come from the
// hand-off's order checker. Its Service is replaced by the production KV rules.
import assert from "node:assert/strict";
import type { Event, SayPhoneFrame, LeaveFrame } from "../chat/generated/message_format.ts";
import { answer, identity } from "../worker/agent/guide.ts";
import { compose } from "../worker/mail.ts";
import { Store, eligible, type Job } from "../worker/rules.ts";
import { consistent, Inventory } from "../worker/inventory.ts";
import { minute } from "../worker/keys.ts";
import { initial, Memory, commit, restart } from "./memory.ts";
import { visitor, reply, summary } from "./store-fixture.ts";

// AC-app-104/111/116: an older image may lose a new choice, never reinstate an old one.
async function replyRecovery() {
  let cases = 0;
  for (const replacement of ["do not email me", "no reply", "skip", "new@example.org"])
    for (const erase of [false, true])
      for (const interrupt of ["before-outside", "after-outside", "committed"]) {
        const { kv, outside } = initial();
        const inv = new Inventory(outside);
        let n = 0;
        const send = async (text: string, stop = false) => {
          const s = new Store(kv, ++n * minute, n === 1 ? "chat" : `say-${n}`);
          const counts = { key: `start/${n}`, hash: "sender", times: [] };
          assert.equal(s.say("guest", counts, { ...visitor, id: `v${n}`, text }).kind, "done");
          const settle = async (store: Store) => {
            if (!stop || interrupt === "committed") return commit(store, inv);
            if (interrupt === "after-outside" && store.pending) inv.apply(store.pending);
            await restart(kv, outside, s.now);
          };
          await settle(s);
          const guide = new Store(kv, s.now, `guide-${n}`);
          const state = guide.state("chat")!;
          const job = eligible(state, guide.head.history, s.now)!;
          const turn = answer(guide.lines("chat"), state.agent);
          assert.ok(guide.answer(job, `guide-${n}`, turn.text, turn.state));
          await settle(guide);
          return job;
        };
        for (const text of ["Other", "Forms", "skip", "skip", "Sam", summary.email!]) await send(text);
        const job = await send("yes");
        const s = new Store(kv, n * minute, "summary");
        assert.equal(s.state("chat")!.chat.summary?.email, summary.email);
        assert.ok(s.state("chat")!.chat.summary?.reply_by);
        const old = kv.copy();
        if (!["skip", "new@example.org"].includes(replacement)) await send(replacement, true);
        else {
          await send("change 6", true);
          await send(replacement);
        }
        const current = s.state("chat")!;
        assert.equal(
          identity(s.lines("chat"), current.agent).email,
          replacement.includes("@") ? replacement : undefined,
        );
        assert.equal(current.chat.summary?.email, undefined);
        assert.equal(
          s.summary(job, { ...summary, version: 3 }),
          false,
          "a late result cannot undo the new choice",
        );
        const recent = kv.copy();
        if (erase) {
          s.erase("chat", "erase", false);
          commit(s, inv);
        }
        inv.rotate({ history: "restore", time: 0, at: n * minute });
        await restart(old, outside, n * minute);
        const restored = new Store(old, n * minute, "read");
        const { agent, chat } = restored.state("chat")!;
        assert.equal(chat.summary!.email, undefined, `${replacement} restored an old address`);
        assert.equal(chat.summary!.reply_by, undefined);
        assert.equal(identity(restored.lines("chat"), agent).email, undefined);
        assert.equal(chat.messages_kept, erase ? "deleted" : "at-service");
        const mail = compose({ kind: "summary", chat: chat.id }, chat)!;
        assert.ok(mail.text.includes("Need: Forms") && !mail.text.includes(summary.email!));
        if (!erase && replacement.includes("@")) {
          inv.rotate({ history: "restore-again", time: 0, at: n * minute });
          await restart(recent, outside, n * minute);
          const newer = new Store(recent, n * minute, "read");
          assert.equal(identity(newer.lines("chat"), newer.state("chat")!.agent).email, replacement);
        }
        cases++;
      }
  console.log(`AC-app-104/111/116: ${cases} reply changes across interrupted commits, erasure and restore`);
}
await replyRecovery();

type Queue = SayPhoneFrame | LeaveFrame;
type World = {
  kv: Memory;
  outside: Memory;
  now: number;
  copy?: Memory;
  queued?: Queue;
  jobs: Job[];
  writing?: Job;
  away: string[];
  seen: number;
  online: string[];
  pending?: number;
  live: boolean;
  checkpoint?: Pick<World, "pending" | "online" | "live">;
  path: string[];
};
// Exercise the checker itself without putting a fault switch in the Worker.
if (process.argv[2] === "refuse-delete") {
  const erase = Store.prototype.erase;
  Store.prototype.erase = function (id, call, owner) {
    if (owner && this.state(id)?.chat.messages_kept === "deleted")
      return { kind: "refused", call, why: "deleted" };
    return erase.call(this, id, call, owner);
  };
}
const start: World = { ...initial(), now: 0, jobs: [], away: [], seen: 0, online: [], live: false, path: [] };
const events = (kv: Memory) => [...kv.list<Event>({ prefix: "event/" })].map(([, e]) => e);
function view(old: string[], changes: Event[]) {
  const items = new Set(old);
  for (const e of changes) {
    if (e.message) items.add(`${e.message.by}/${e.message.id}`);
    if (e.summary) items.add("summary");
    if (e.event === "joined") items.add("joined");
    if (e.event === "left") items.delete("joined");
    if (e.event === "messages-deleted" || e.event === "conversation-deleted") {
      const keep = e.event === "messages-deleted" && items.has("summary");
      items.clear();
      if (keep) items.add("summary");
    }
  }
  return [...items].sort();
}
function actions(w: World) {
  const s = new Store(w.kv, w.now, "inspect");
  const ops = ["m1", "m2", "join", "return", "visitor-delete", "owner-delete", "end", "minute"];
  if (s.phone("p")) ops.push("unpair");
  if (s.state("chat")?.chat.answered_by === "answerer") {
    ops.push("leave", "send");
    if (s.phone("p") && !w.queued) ops.push("queue-leave", "queue-send");
  }
  if (w.queued) ops.push("deliver");
  if (w.writing) ops.push("summary");
  w.jobs.forEach((_, i) => ops.push(`answer-${i}`));
  if (!w.copy) ops.push("copy");
  else if (s.head.history === "launch") ops.push("restore");
  return ops;
}
const covered = new Set<string>();
async function step(w: World, op: string) {
  const next = { ...w, kv: w.kv.copy(), outside: w.outside.copy(), path: [...w.path, op] };
  const inv = new Inventory(next.outside);
  let s = new Store(next.kv, w.now, `op${w.path.length}`);
  const before = s.state("chat"),
    c = before?.chat,
    last = s.last;
  const exists = !!before?.key,
    joined = c?.answered_by === "answerer";
  const meta = {
    conversation: "chat",
    call: `call${w.path.length}`,
    history: s.head.history,
    generation: c?.generation ?? 0,
  };
  const expected: string[] = [];
  const duplicate = (id: string) => w.online.some((item) => item.endsWith(`/${id}`));
  const message = (id: string): SayPhoneFrame => ({
    ...meta,
    kind: "say-phone",
    text: reply,
    id,
    until: w.now + 2 * minute,
  });
  switch (op) {
    case "m1":
    case "m2": {
      const old = inv.lookup("visitor", w.now);
      if (!old.receipt && consistent(old, s.head, s.byKey("visitor")?.chat.id ?? null)) {
        if (!exists) {
          expected.push("began");
          s.operation = "chat";
        }
        if (!duplicate(op)) expected.push("message");
        s.say("visitor", { times: [], key: "start/chat", hash: "sender" }, { ...visitor, id: op });
      }
      break;
    }
    case "join":
      if (exists && !joined) expected.push("joined");
      s.act("q", { ...meta, kind: "join" });
      break;
    case "leave":
      expected.push("left");
      s.act("q", { ...meta, kind: "leave" });
      break;
    case "send":
      if (!duplicate("o2")) expected.push("message");
      s.act("q", message("o2"));
      break;
    case "queue-leave":
      next.queued = { ...meta, kind: "leave" };
      break;
    case "queue-send":
      next.queued = message("o1");
      break;
    case "deliver": {
      const f = w.queued!;
      if (
        s.phone("p") &&
        joined &&
        exists &&
        f.history === meta.history &&
        f.generation === meta.generation
      ) {
        if (f.kind === "leave") expected.push("left");
        else if (w.now < f.until && !duplicate(f.id)) expected.push("message");
      }
      s.act("p", f);
      delete next.queued;
      break;
    }
    case "minute":
      next.now += minute;
      s.now = next.now;
      s.idle();
      break;
    case "end":
      if (exists && c?.status === "live") {
        expected.push("ended");
        next.writing = { id: "chat", ...meta, turn: before!.turn };
      }
      s.end("chat");
      break;
    case "summary": {
      const job = w.writing!;
      if (exists && before!.turn === job.turn && job.generation === meta.generation) expected.push("summary");
      s.summary(job, { ...summary, version: (c?.summary?.version ?? 0) + 1 });
      delete next.writing;
      break;
    }
    case "visitor-delete":
    case "owner-delete": {
      const owner = op === "owner-delete";
      if (exists || (owner && c))
        expected.push(!owner && c?.summary ? "messages-deleted" : "conversation-deleted");
      s.erase("chat", meta.call, owner);
      break;
    }
    case "unpair":
      s.revoke("p");
      break;
    case "copy":
      next.copy = w.kv;
      next.checkpoint = { pending: w.pending, online: w.online, live: w.live };
      break;
    case "restore": {
      next.kv = w.copy!.copy();
      inv.rotate({ history: "restored", time: 0, at: w.now });
      await restart(next.kv, next.outside, w.now);
      s = new Store(next.kv, w.now, "inspect");
      if (s.state("chat")?.key) {
        assert.equal(s.state("chat")!.chat.answered_by, c?.answered_by, "ownership rolled back");
        assert.equal(s.state("chat")!.chat.generation, c?.generation, "generation rolled back");
      }
      assert.ok(
        !events(next.kv).some(
          (e) => e.event.endsWith("deleted") && !events(w.copy!).find((old) => old.n === e.n),
        ),
        "restore published deletion",
      );
      // Restore the independently observed snapshot, then apply the outside
      // ownership and erasure decisions, not the service's restored events.
      const saved = w.checkpoint!;
      const retained = w.online.includes("summary") && saved.online.includes("summary");
      const keep =
        w.online.some((item) => item.startsWith("visitor/")) &&
        saved.online.some((item) => item.startsWith("visitor/"));
      next.online = keep ? saved.online.filter((item) => item !== "joined") : retained ? ["summary"] : [];
      if (keep && w.online.includes("joined")) next.online.push("joined");
      next.online.sort();
      next.live = keep && saved.live;
      next.pending = keep ? saved.pending : undefined;
      next.away = [];
      next.seen = 0;
      delete next.writing;
      break;
    }
    case "return":
      next.away = view(w.away, s.replay(w.seen) as Event[]);
      next.seen = s.last;
      break;
    default: {
      const i = Number(op.split("-")[1]),
        job = w.jobs[i];
      next.jobs = w.jobs.filter((_, n) => n !== i);
      if (
        exists &&
        !joined &&
        w.live &&
        job.turn === w.pending &&
        job.history === meta.history &&
        job.generation === meta.generation
      )
        expected.push("message");
      s.answer(job, `a${job.turn}`, reply);
    }
  }
  commit(s, inv);
  const state = s.state("chat"),
    after = state?.chat,
    all = events(next.kv);
  assert.deepEqual(
    s.emitted.map((e) => e.event),
    expected,
    "wrong event or refused transition",
  );
  if (op !== "restore") assert.equal(s.last, last + expected.length, "wrong sequence");
  for (const name of expected) covered.add(name);
  if (expected.includes("conversation-deleted")) assert.equal(after, undefined);
  if (expected.includes("messages-deleted")) assert.deepEqual(after?.summary, c!.summary);
  if (w.path.includes("unpair") || op === "unpair") assert.equal(s.phone("p"), false);
  if (inv.lookup("visitor", w.now).receipt) {
    assert.equal(
      all.some((e) => e.message),
      false,
      "deleted words replayed",
    );
    assert.equal(state?.key, undefined);
  }
  const ids = all.flatMap((e) => (e.message ? [e.message.id] : []));
  assert.equal(ids.length, new Set(ids).size, "duplicate message");
  if (state?.key && op !== "restore") {
    const transition = expected.includes("joined") || expected.includes("left");
    assert.equal(after!.generation, meta.generation + Number(transition));
    assert.equal(after!.answered_by === "answerer", transition ? !joined : joined);
  }
  if (op !== "restore") {
    next.online = view(w.online, s.emitted);
    if (expected.includes("message")) {
      const visitor = op === "m1" || op === "m2";
      next.pending = visitor ? last + expected.indexOf("message") + 1 : undefined;
      if (visitor) next.live = true;
    }
    if (expected.includes("ended")) next.live = false;
    if (expected.some((e) => e.endsWith("deleted"))) {
      next.live = false;
      next.pending = undefined;
    }
  }
  assert.equal(!!after?.waiting, next.pending !== undefined, "pending visitor turn lost");
  assert.equal(after?.status === "live", next.live, "live turn changed");
  const job = state && eligible(state, s.head.history, s.now);
  const needed = next.live && next.pending !== undefined && !next.online.includes("joined");
  if (job) assert.equal(job.turn, next.pending, "wrong pending turn");
  assert.equal(!!job, needed, "missing or stale guide work");
  if (
    job &&
    !next.jobs.some(
      (j) => j.turn === job.turn && j.history === job.history && j.generation === job.generation,
    )
  )
    next.jobs = [...next.jobs, job];
  if (op === "return") assert.deepEqual(next.away, next.online, "missed replay");
  return next;
}
// Ignore call receipts for immediate actions: each has a fresh id. The one
// delayed request, high-water marks, both storage images and jobs remain in the key.
function image(kv: Memory) {
  return [...kv.rows].filter(
    ([key]) => !key.includes("/call/") && !key.startsWith("search/") && !key.startsWith("expiry/"),
  );
}
function key(w: World) {
  return JSON.stringify([
    image(w.kv),
    image(w.outside),
    w.copy && image(w.copy),
    w.now,
    w.jobs,
    w.queued,
    w.away,
    w.seen,
    w.pending,
    w.live,
    w.online,
    w.checkpoint,
    w.writing,
  ]);
}
let steps = 0,
  states = 1;
let front = [start];
for (let depth = 1; depth <= 6; ++depth) {
  const next: World[] = [],
    seen = new Set<string>();
  for (const w of front)
    for (const op of actions(w)) {
      try {
        const child = await step(w, op);
        ++steps;
        if (depth === 6) continue;
        const k = key(child);
        if (!seen.has(k)) {
          seen.add(k);
          next.push(child);
          ++states;
        }
      } catch (error) {
        console.error("AC-app-103 counterexample:", [...w.path, op].join(" > "));
        throw error;
      }
    }
  front = next;
}
for (const kind of [
  "message",
  "joined",
  "left",
  "ended",
  "summary",
  "messages-deleted",
  "conversation-deleted",
])
  assert.ok(covered.has(kind));
console.log(
  `AC-app-103: ${steps} transitions from ${states} explored situations through six actions on Store and Inventory`,
);
