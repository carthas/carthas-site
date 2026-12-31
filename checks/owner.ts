// Two rules of the owner command, over every order of a few actions on the real code.
// Source: AC-app-104, AC-app-129 and "How it proves itself" in design/contact/owner-command.md.
import assert from "node:assert/strict";
import { Inventory } from "../worker/inventory.ts";
import { bytes, encode, minute, random } from "../worker/keys.ts";
import { challenge, holds, open, site } from "../worker/pairing.ts";
import { leave } from "../worker/recovery.ts";
import { Store } from "../worker/rules.ts";
import { commit, initial, Memory, restart } from "./memory.ts";
import { summary, visitor } from "./store-fixture.ts";

async function signer() {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, [
    "sign",
    "verify",
  ]);
  const sign = async (payload: unknown[]) =>
    encode(
      await crypto.subtle.sign(
        { name: "ECDSA", hash: "SHA-256" },
        pair.privateKey,
        bytes(JSON.stringify(payload)),
      ),
    );
  return { key: encode(await crypto.subtle.exportKey("raw", pair.publicKey)), sign };
}
const [first, second, stranger] = [await signer(), await signer(), await signer()];

// Rule 1: only the current owner key's signature on a fresh challenge gives a pass,
// once, for ten minutes. command.ts checks that every call asks for that pass.
type Approval = {
  kv: Memory;
  now: number;
  owner: typeof first;
  asked: { token: string; at: number; used: boolean }[];
  passes: { pass: string; at: number; owner: typeof first }[];
};
const approvals = {
  ask: async (w: Approval) => {
    w.asked.push({ token: challenge(w.kv, w.now), at: w.now, used: false });
  },
  approve: (w: Approval) => answers(w, w.owner, "computer", 1),
  "approve twice at once": (w: Approval) => answers(w, w.owner, "computer", 2),
  "stranger signs": (w: Approval) => answers(w, stranger, "computer", 1),
  "old owner signs": (w: Approval) => answers(w, first, "computer", 1),
  "signed for a phone": (w: Approval) => answers(w, w.owner, "phone", 1),
  "five minutes": async (w: Approval) => void (w.now += 5 * minute),
  "new owner key": async (w: Approval) => void (w.owner = second),
};
async function answers(w: Approval, by: typeof first, purpose: string, times: number) {
  // The newest challenge and the first one, which may be used up or too old.
  for (const asked of new Set([w.asked.at(-1), w.asked[0]])) {
    const token = asked?.token ?? random();
    const signature = await by.sign([token, site, purpose]);
    const results = await Promise.all(
      Array.from({ length: times }, () => open(w.kv, w.now, w.owner.key, token, signature)),
    );
    const good =
      asked && !asked.used && w.now < asked.at + 10 * minute && by === w.owner && purpose === "computer";
    const given = results.filter((pass) => pass !== undefined);
    assert.equal(given.length, good ? 1 : 0, "one approval, one pass");
    if (asked) asked.used = true;
    for (const pass of given) w.passes.push({ pass, at: w.now, owner: w.owner });
  }
}
let runs = 0;
async function approve(w: Approval, path: string[], depth: number) {
  for (const { pass, at, owner } of w.passes) {
    const good = w.now < at + 10 * minute && owner === w.owner;
    assert.equal(await holds(w.kv, w.now, w.owner.key, pass), good, `a pass after ${path.join(" > ")}`);
  }
  ++runs;
  if (!depth) return;
  for (const [name, act] of Object.entries(approvals)) {
    const next = { ...w, kv: w.kv.copy(), asked: w.asked.map((a) => ({ ...a })), passes: [...w.passes] };
    try {
      await act(next);
    } catch (error) {
      console.error("Counterexample:", [...path, name].join(" > "));
      throw error;
    }
    await approve(next, [...path, name], depth - 1);
  }
}
const fresh = { kv: new Memory(), now: 0, owner: first, asked: [], passes: [] };
if (process.argv[2] === "approvals") {
  await approve(fresh, [], 5);
  console.log(`AC-app-129: every order of up to five approval actions, ${runs} in all, on the real sign-in`);
  process.exit();
}

// Rule 2: after a restore, whichever step it stopped at, deleted chats stay
// deleted, unpaired phones stay out, the owner's switch stays as it is now, and
// the outcome says the store went back only if it did.
type World = {
  kv: Memory;
  outside: Memory;
  copy?: { kv: Memory; chats: string[]; emptied: string[] };
  chats: string[];
  begun: string[];
  gone: string[];
  emptied: string[];
  out: string[];
  open?: boolean;
  restores: number;
};
const stops = ["sync", "list", "answer", "store", "none"] as const;
async function goBack(w: World, stop: (typeof stops)[number]) {
  const history = `restore-${++w.restores}`,
    inventory = new Inventory(w.outside),
    before = w.kv;
  const dies = (step: string) => {
    if (step === stop) throw Error("stopped");
  };
  let went = false;
  const restoration = { history, time: 0, at: 0, open: w.kv.get<boolean>("open") };
  await leave(
    { kv: w.kv, sync: async () => dies("sync") },
    {
      rotate: async (r) => {
        dies("list");
        inventory.rotate(r);
        dies("answer");
      },
    },
    restoration,
    async () => {
      dies("store");
      w.kv = w.copy!.kv.copy();
      went = true;
    },
  ).catch((error) => assert.equal(error.message, "stopped"));
  const told = inventory.head().history === history;
  // The reconciliation itself may stop before any of its calls and start again.
  const [kv, outside] = [w.kv.copy(), w.outside.copy()];
  await restart(w.kv, w.outside, 0);
  for (let at = 1; ; ++at) {
    const [again, list] = [kv.copy(), outside.copy()];
    let left = at;
    const finished = await restart(again, list, 0, () => {
      if (!--left) throw Error("stopped");
    }).then(
      () => true,
      () => false,
    );
    if (finished) break;
    await restart(again, list, 0);
    assert.deepEqual([...again.rows].sort(), [...w.kv.rows].sort(), `stopped before call ${at}`);
    assert.deepEqual([...list.rows].sort(), [...w.outside.rows].sort());
  }
  assert.equal(before === w.kv, !went);
  if (told) {
    const back = w.copy!.chats.filter(
      (id) => w.gone.includes(id) || (w.emptied.includes(id) && !w.copy!.emptied.includes(id)),
    );
    const kept = went ? back.length : 0;
    assert.deepEqual(new Inventory(w.outside).restoration()!.outcome, { went, kept }, "wrong outcome");
  }
  if (went) w.chats = w.copy!.chats.filter((id) => !w.gone.includes(id));
}
function look(w: World) {
  const store = new Store(w.kv, 0, "look");
  for (const id of w.begun) {
    const here = w.chats.includes(id),
      words = [...w.kv.list({ prefix: `detail/${id}/message/` })].length;
    assert.equal(!!store.state(id), here, `${id} came back or went missing`);
    assert.equal(words > 0, here && !w.emptied.includes(id), `words of ${id}`);
  }
  for (const phone of ["p", "q"]) assert.equal(store.phone(phone), !w.out.includes(phone), `phone ${phone}`);
  assert.equal(w.kv.get("open"), w.open, "the owner's switch moved");
}
function options(w: World) {
  const ops = ["copy", w.open ? "off" : "on"];
  for (const id of ["a", "b"])
    if (!w.begun.includes(id)) {
      if (w.open !== false) ops.push(`begin ${id}`);
    } else if (w.chats.includes(id)) {
      ops.push(`owner-deletes ${id}`);
      if (!w.emptied.includes(id)) ops.push(`visitor-deletes ${id}`);
    }
  if (!w.out.includes("p")) ops.push("unpair p");
  if (w.copy) ops.push(...stops.map((stop) => `restore ${stop}`));
  return ops;
}
async function act(w: World, op: string): Promise<World> {
  const [name, id] = op.split(" ");
  const next: World = { ...w, kv: w.kv.copy(), outside: w.outside.copy() };
  // One name for each action, so that two orders with one result count as one situation.
  const store = new Store(next.kv, 0, op);
  switch (name) {
    case "copy":
      next.copy = { kv: w.kv, chats: w.chats, emptied: w.emptied };
      break;
    case "on":
    case "off":
      next.kv.put("open", (next.open = name === "on"));
      break;
    case "begin": {
      store.operation = id;
      const sender = { key: `start/${id}`, times: [], hash: id };
      assert.equal(store.say(`visitor-${id}`, sender, { ...visitor, id }, "ready").kind, "done");
      commit(store, new Inventory(next.outside));
      const s = new Store(next.kv, 0, `end ${id}`),
        { turn, chat } = s.state(id)!;
      s.end(id);
      s.summary({ id, history: s.head.history, turn, generation: chat.generation }, summary);
      next.chats = [...w.chats, id];
      next.begun = [...w.begun, id];
      break;
    }
    case "owner-deletes":
    case "visitor-deletes":
      assert.equal(store.erase(id, op, name === "owner-deletes").kind, "done");
      if (name === "owner-deletes") {
        next.gone = [...w.gone, id];
        next.chats = w.chats.filter((chat) => chat !== id);
      } else next.emptied = [...w.emptied, id];
      break;
    case "unpair":
      store.revoke(id);
      next.out = [...w.out, id];
      break;
    case "restore":
      await goBack(next, id as (typeof stops)[number]);
  }
  if (name !== "restore") commit(store, new Inventory(next.outside));
  look(next);
  return next;
}
const base = initial();
for (const phone of ["p", "q"]) base.kv.put(`phone/${phone}`, { name: phone, pairedAt: 0 });
let front: World[] = [{ ...base, chats: [], begun: [], gone: [], emptied: [], out: [], restores: 0 }];
let steps = 0,
  restored = 0;
for (let depth = 1; depth <= 6; ++depth) {
  const next = new Map<string, World>();
  for (const w of front)
    for (const op of options(w)) {
      try {
        const child = await act(w, op);
        ++steps;
        if (op.startsWith("restore")) ++restored;
        if (depth < 6)
          next.set(JSON.stringify([...child.kv.rows, child.outside.rows, child.copy?.kv].map(plain)), child);
      } catch (error) {
        console.error(
          `Counterexample at action ${depth}:`,
          op,
          JSON.stringify({ ...w, kv: 0, outside: 0, copy: w.copy?.chats }),
        );
        throw error;
      }
    }
  front = [...next.values()];
}
function plain(value: unknown): unknown {
  if (value instanceof Memory) return [...value.rows];
  return value instanceof Map ? [...value] : value;
}
console.log(
  `AC-app-104: ${steps} steps through every order of six actions, ${restored} of them restores stopped at every point`,
);
