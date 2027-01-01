// AC-app-108/123/134. Runs every order of Send, provider results, Join, Leave,
// deletion, closing, restart, a new day and fresh funding, up to six steps,
// on the real agent code, chat rules and ledger. What must hold comes from
// controls 3 to 5 of the launch decisions and is counted here on its own, from
// the requests that left and the receipts that came back.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { Ledger } from "../worker/budget.ts";
import { answer } from "../worker/agent/guide.ts";
import { summarize, type Funds } from "../worker/agent/intake.ts";
import { Inventory } from "../worker/inventory.ts";
import { day, minute } from "../worker/keys.ts";
import { eligible, Store } from "../worker/rules.ts";
import { commit, initial, type Memory } from "./memory.ts";
import { completion } from "./provider.ts";
import { visitor } from "./store-fixture.ts";

const summaryHold = 3_686_400,
  receipt = 246_000;
// Nine tenths of this pays for one new chat and a little more, never for two.
const credit = 8_000_000;
const noon = Date.parse("2026-12-10T20:00:00Z");
const depth = 6;

const faults: Record<string, () => void> = {
  // A retry goes out under the reservation of the request before it.
  "free-retry"() {
    const real = Ledger.prototype.reserve;
    Ledger.prototype.reserve = function (a) {
      if ([...this.kv.list<{ chat: string }>({ prefix: "hold/" })].some(([, row]) => row.chat === a.chat))
        return true;
      return real.call(this, a);
    };
  },
  // Deleting a chat gives back money that the provider may still charge.
  "forget-charge"() {
    const real = Ledger.prototype.forget;
    Ledger.prototype.forget = function (chat) {
      real.call(this, chat);
      for (const [key, row] of [...this.kv.list<{ chat: string }>({ prefix: "hold/" })])
        if (row.chat === chat) this.settle(Number(key.slice(5)), 0);
    };
  },
  "keep-provision"() {
    Ledger.prototype.release = function (chat) {
      this.kv.delete(`finish/${chat}`);
    };
  },
  "ignore-stop"() {
    Ledger.prototype.stop = () => undefined;
  },
  "last-tenth"() {
    const real = Ledger.prototype.provide;
    Ledger.prototype.provide = function (a) {
      this.kv.put(`cost/${a.chat}`, this.kv.get(`cost/${a.chat}`) ?? 1);
      return real.call(this, a);
    };
  },
  "late-summary"() {
    const real = Store.prototype.summary;
    Store.prototype.summary = function (job, value) {
      const s = this.state(job.id);
      return real.call(this, s ? { ...job, turn: s.turn, generation: s.chat.generation } : job, value);
    };
  },
  "lose-cancelled"() {
    Ledger.prototype.cancel = function (id) {
      return this.settle(id, 0);
    };
  },
};
const fault = process.argv[2];
if (fault) faults[fault]();

type Request = { chat: string; work: string; resolve: (r: Response) => void };
type Ended = "receipt" | "unknown";
const chats = ["a", "b"] as const;
const written = JSON.stringify({ need: "Not stated yet.", facts: [], unknown: [] });

class World {
  kv: Memory;
  outside: Memory;
  now = noon;
  epoch = 0;
  tasks = 0;
  sends = 0;
  running = new Set<string>();
  tries = new Map<string, number>();
  flying: Request[] = [];
  // The check's own books.
  requests: (Omit<Request, "resolve"> & { ended?: Ended; day: number })[] = [];
  provisioned = new Set<string>();
  deleted = new Set<string>();
  spent: number[] = [];
  stopped = false;
  failure?: unknown;
  cancelled = 0;
  // A reservation that is still on its way to the ledger, one in each path.
  slow: "" | "next" | "waiting" | "used" = "";
  grant = () => {};
  // Which work is about to ask, so that its request can be named.
  asking = { chat: "", work: "" };

  constructor() {
    const { kv, outside } = initial();
    this.kv = kv;
    this.outside = outside;
    assert.ok(this.ledger.approve(this.funding()));
  }
  funding() {
    const balance = credit - this.total();
    return {
      useBalance: false as const,
      allowance: credit,
      credit,
      balance,
      verifiedUntil: this.now + 20 * day,
    };
  }
  total = () => this.spent.reduce((a, b) => a + b, 0);
  get ledger() {
    return new Ledger(this.outside, this.now);
  }
  store(operation = `op${this.sends}`) {
    return new Store(this.kv, this.now, operation);
  }
  commit(store: Store) {
    const erased = store.pending?.change.action === "erase" && store.pending.change.deletion.id;
    commit(store, new Inventory(this.outside));
    if (erased) this.ledger.forget(erased);
  }
  held() {
    const open = this.requests.filter((r) => r.ended !== "receipt");
    return (open.length + this.provisioned.size) * summaryHold;
  }
  // Called in place of fetch: the one place where a request can leave.
  leaves(body: { max_tokens: number; response_format?: { type: string } }): Promise<Response> {
    assert.equal(body.max_tokens, 1024);
    assert.equal(body.response_format?.type, "json_object");
    const { chat, work } = this.asking;
    assert.ok(!this.deleted.has(chat), "the words of a deleted chat left");
    assert.equal(this.stopped, false, "a request left after a refusal about money");
    this.provisioned.delete(chat);
    this.requests.push({ chat, work, day: this.now });
    assert.equal(
      this.requests.filter((r) => r.work === work).length,
      1,
      "a second request for one summary attempt",
    );
    return new Promise((resolve) => this.flying.push({ chat, work, resolve }));
  }
  funds(chat: string, work: string): Funds {
    return {
      nextAttempt: async () => this.ledger.next,
      reserve: async (a) => {
        if (this.slow === "next") {
          this.slow = "waiting";
          await new Promise<void>((resolve) => (this.grant = resolve));
        }
        const taken = this.ledger.reserve(a);
        if (taken) this.asking = { chat, work };
        return taken;
      },
      settle: async (id, cost) => this.ledger.settle(id, cost),
      cancel: async (id) => {
        this.cancelled++;
        return this.ledger.cancel(id);
      },
      stop: async (why) => this.ledger.stop(why),
    };
  }
  run(name: string, work: (alive: () => boolean) => Promise<void>) {
    const epoch = this.epoch;
    this.running.add(name);
    this.tasks++;
    work(() => epoch === this.epoch)
      .catch((error) => (this.failure ??= error))
      .finally(() => {
        if (epoch !== this.epoch) return;
        this.tasks--;
        this.running.delete(name);
      });
  }
  payer = (chat: string) => ({
    chat,
    subject: { sender: `s-${chat}`, localSender: `l-${chat}`, identifiedAt: this.now },
  });
  begin(chat: string) {
    const store = this.store();
    const state = store.state(chat);
    const job = state && eligible(state, store.head.history, this.now);
    if (!state || !job) return;
    const first = !this.provisioned.has(chat) && !this.requests.some((r) => r.chat === chat);
    if (!this.ledger.provide({ chat, ...this.payer(chat).subject })) return;
    this.provisioned.add(chat);
    if (first) assert.ok((this.total() + this.held()) * 10 <= credit * 9, "a new chat took the last tenth");
    const turn = answer(store.lines(chat), state.agent);
    assert.ok(store.answer(job, `answer-${job.turn}`, turn.text, turn.state));
  }
  write(chat: string) {
    const tries = (this.tries.get(chat) ?? 0) + 1;
    this.tries.set(chat, tries);
    this.run(`summary/${chat}`, async (alive) => {
      const store = this.store();
      const state = store.state(chat)!;
      const job = {
        id: chat,
        history: store.head.history,
        turn: state.turn,
        generation: state.chat.generation,
      };
      const outcome = await summarize(
        this.funds(chat, `summary/${chat}/${job.turn}/${tries}`),
        "key",
        this.payer(chat),
        store.lines(chat),
        state.agent,
        state.chat.summary,
        1000,
        () => {
          const s = this.store().state(chat);
          return !!s?.key && s.turn === job.turn && s.chat.generation === job.generation;
        },
      );
      if (
        !alive() ||
        outcome.kind === "stale" ||
        (outcome.kind === "failed" && outcome.retry !== false && tries < 3)
      )
        return;
      if (outcome.kind === "done") {
        const before = this.store().state(chat);
        const fresh = !!before?.key && before.turn === job.turn && before.chat.generation === job.generation;
        assert.equal(this.store().summary(job, outcome.value), fresh, "a late summary was stored");
      } else if (this.store().missing(job)) {
        this.ledger.release(chat);
        this.provisioned.delete(chat);
      }
    });
  }
  ops() {
    const list = ["approve", "day"];
    for (const chat of chats) {
      const state = this.store().state(chat);
      if (!this.deleted.has(chat)) list.push(`send-${chat}`);
      if (!state) continue;
      if (this.kv.get(`due/${chat}`) && !this.running.has(`summary/${chat}`)) list.push(`write-${chat}`);
      // The second chat only competes for money. The first one tries everything.
      if (chat === "b") continue;
      list.push(state.chat.answered_by === "answerer" ? "leave" : "join", "delete");
      if (state.chat.status === "live") list.push("close");
    }
    // The same summary, with time for something else before its money is reserved.
    if (!this.slow && !this.flying.length)
      list.push(...list.filter((op) => /^write-a$/.test(op)).map((op) => `slow${op}`));
    if (this.slow === "waiting") list.push("grant");
    if (this.flying.length) list.push("restart");
    this.flying.forEach((_, i) => list.push(`receipt-${i}`, `lost-${i}`, `refused-${i}`));
    return list;
  }
  async step(op: string) {
    if (op.startsWith("slow")) this.slow = "next";
    const [name, which] = op.replace(/^slow/, "").split("-");
    const s = this.store();
    const phone = (kind: "join" | "leave") =>
      s.act("p", {
        kind,
        call: `call${this.sends++}`,
        conversation: "a",
        generation: s.state("a")!.chat.generation,
        history: s.head.history,
      });
    switch (name) {
      case "send": {
        const counts = { times: [], key: `start/${which}`, hash: which };
        const store = this.store(which);
        // The page sends under its own ids; two sends are two messages.
        store.say(`key-${which}`, counts, { ...visitor, id: `m${this.sends++}` }, "ready");
        this.commit(store);
        this.begin(which);
        break;
      }
      case "join":
      case "leave":
        phone(name);
        this.commit(s);
        if (name === "leave") this.begin("a");
        break;
      case "delete":
        s.erase("a", "erase", true);
        this.commit(s);
        this.deleted.add("a");
        this.provisioned.delete("a");
        break;
      case "close":
        s.end("a");
        break;
      case "write":
        this.write(which);
        break;
      case "grant":
        this.slow = "used";
        this.grant();
        break;
      case "approve":
        // The owner reads the balance only after every open receipt is known.
        assert.ok(this.ledger.approve(this.funding()));
        this.stopped = false;
        break;
      case "day":
        this.now += day;
        for (const chat of chats) this.store().idle();
        break;
      case "restart":
        // Nobody receives these summaries any more. Their cost stays unknown.
        for (const r of this.requests) r.ended ??= "unknown";
        this.epoch++;
        if (this.slow === "waiting") this.slow = "used";
        this.tasks = 0;
        this.flying = [];
        this.running.clear();
        break;
      default: {
        const [request] = this.flying.splice(Number(which), 1);
        const row = this.requests.find((r) => r.work === request.work && !r.ended)!;
        if (name === "receipt") {
          row.ended = "receipt";
          this.spent.push(receipt);
          this.settledAt.push(this.now);
          request.resolve(Response.json(completion(written)));
        } else {
          row.ended = "unknown";
          this.stopped ||= name === "refused";
          request.resolve(new Response("", { status: name === "refused" ? 402 : 503 }));
        }
      }
    }
    // Everything that can go on has done so once each task waits for a request.
    while (this.tasks > this.flying.length + Number(this.slow === "waiting") && !this.failure)
      await new Promise(setImmediate);
    if (this.failure) throw this.failure;
    this.check();
  }
  settledAt: number[] = [];
  check() {
    const kv = this.outside;
    if (this.stopped) assert.equal(this.ledger.status(true), "trouble", "a stop about money did not persist");
    assert.equal(
      kv.get<number>("sequence") ?? 0,
      this.requests.length + this.cancelled,
      "a request without its own reservation",
    );
    assert.equal(kv.get<number>("held") ?? 0, this.held(), "held money differs from open requests");
    const balance = kv.get<{ balance: number }>("funding")!.balance;
    assert.equal(balance, credit - this.total(), "a receipt was not settled exactly once");
    assert.ok(this.total() + this.held() <= credit, "more was promised than allocated");
    const today = this.settledAt.filter((at) => at === this.now).length * receipt;
    const date = new Date(this.now).toISOString().slice(0, 10);
    for (const zone of ["u", "p"]) {
      const window = (key: string) => kv.get<{ value: number }>(key)?.value ?? 0;
      assert.equal(window(`day/${zone}/${date}`), today, "a day's total differs from its receipts");
      assert.equal(window(`month/${zone}/${date.slice(0, 7)}`), this.total(), "the month's total differs");
    }
    const turns = new Set<string>();
    for (const chat of this.deleted)
      assert.equal(this.store().state(chat), undefined, "a deleted chat came back");
    for (const chat of chats) {
      let waiting = 0;
      for (const line of this.store().lines(chat))
        if (line.by === "visitor") waiting = line.n;
        else {
          assert.ok(waiting && !turns.has(`${chat}/${waiting}`), "two answers to one turn");
          turns.add(`${chat}/${waiting}`);
        }
    }
  }
  key() {
    const rows = (kv: Memory) =>
      [...kv.rows].filter(([key]) => !/\/call\/|^search\/|^expiry\//.test(key)).sort();
    return JSON.stringify([
      rows(this.kv),
      rows(this.outside),
      this.now,
      this.flying.map(({ chat, work }) => [chat, work]),
      this.requests,
      [...this.provisioned],
      [...this.running],
      [...this.tries],
      this.settledAt,
      this.stopped,
      this.slow,
      this.cancelled,
    ]);
  }
}

let world = undefined as unknown as World;
let serial = 0;
// Plain replacements: the test runner's mocks would keep every call in memory.
Date.now = () => world?.now ?? noon;
AbortSignal.timeout = () => new AbortController().signal;
globalThis.fetch = async (_, init) => {
  try {
    return await world.leaves(JSON.parse(init!.body as string));
  } catch (error) {
    // The agent reads a failed fetch as an outage, which would hide the finding.
    world.failure ??= error;
    throw error;
  }
};
// The same path gives the same names, so that equal situations compare equal.
crypto.getRandomValues = (bytes) => {
  new DataView(bytes!.buffer).setUint32(0, ++serial);
  return bytes;
};
async function replay(path: string[]) {
  serial = 0;
  world = new World();
  for (const op of path) await world.step(op);
  return world;
}

let steps = 0;
const seen = new Set<string>();
const covered = new Set<string>();
let front = [{ path: [] as string[], ops: (await replay([])).ops() }];
for (let length = 1; length <= depth; length++) {
  const next: typeof front = [];
  for (const { path, ops } of front)
    for (const op of ops) {
      const child = [...path, op];
      try {
        await replay(child);
      } catch (error) {
        console.error("AC-app-123 counterexample:", child.join(" > "));
        throw error;
      }
      steps++;
      covered.add(op);
      const key = createHash("sha256").update(world.key()).digest("base64");
      if (seen.has(key)) continue;
      seen.add(key);
      next.push({ path: child, ops: world.ops() });
    }
  front = next;
}
for (const op of [
  "leave",
  "delete",
  "restart",
  "write-a",
  "write-b",
  "receipt-0",
  "lost-0",
  "refused-0",
  "grant",
  "slowwrite-a",
])
  assert.ok(covered.has(op), op);
console.log(
  `AC-app-108/123/134: ${steps} steps from ${seen.size} situations, every order through ${depth} steps of two chats on the agent, rules and ledger`,
);
