import assert from "node:assert/strict";
import { test } from "node:test";
import { Inventory, consistent, verify } from "../worker/inventory.ts";
import { alarmTime, day, expire, expiring, minute, random } from "../worker/keys.ts";
import { identify, issueTicket, traffic } from "../worker/sender.ts";
import { Store, eligible } from "../worker/rules.ts";
import { page, type SearchState } from "../worker/search.ts";
import { Ledger, type Attempt } from "../worker/budget.ts";
import { challenge, issue, pair, site, type PairRequest } from "../worker/pairing.ts";
import { bytes, encode, fingerprint } from "../worker/keys.ts";
import { commit, initial, Memory, restart } from "./memory.ts";
import { siteShare } from "./provider.ts";
import { reply, visitor, summary } from "./store-fixture.ts";

const now = summary.written_at;
test("AC-app-105/137: pages finishing in one clock tick re-arm distinctly without moving future deadlines", () => {
  const tick = 1_798_540_000_000;
  for (const [due, expected] of [
    [1_798_539_940_000, 1_798_540_000_001],
    [1_798_539_999_999, 1_798_540_000_001],
    [1_798_540_000_000, 1_798_540_000_001],
    [1_798_540_000_001, 1_798_540_000_001],
    [1_798_540_600_000, 1_798_540_600_000],
    [1_803_724_000_000, 1_803_724_000_000],
    [Infinity, Infinity],
  ])
    assert.equal(alarmTime(due, tick), expected);
});

function service() {
  const { kv, outside } = initial();
  const inventory = new Inventory(outside);
  const get = (id: string, t = now) => new Store(kv, t, id);
  async function begin(id: string, sender = id, t = now, text = visitor.text) {
    const store = get(id, t);
    const result = store.say(
      id,
      await traffic(kv, t, { sender, previous: sender }, id),
      { ...visitor, text },
      "ready",
    );
    commit(store, inventory);
    return result.kind;
  }
  return { get, begin, inventory, kv, outside };
}

test("AC-app-104/116/137: interrupted erase, 30-day rollback and day-61 reconciliation", async () => {
  for (const interrupted of ["before-outside", "after-outside", "after-commit"]) {
    const { get, begin, inventory, kv, outside } = service();
    const ids = ["visitor", "owner", "kept"];
    for (const id of ids) {
      await begin(id);
      const s = get(`summary-${id}`);
      assert.ok(s.summary(eligible(s.state(id)!, s.head.history, s.now)!, summary));
    }
    const copy = kv.copy(),
      cursor = inventory.head();
    for (const id of ids.slice(0, 2)) {
      const s = get(`delete-${id}`);
      s.erase(id, "request", id === "owner");
      assert.ok(s.byKey(id), "no erasure before outside intent");
      if (interrupted !== "before-outside") inventory.apply(s.pending!);
      if (interrupted === "after-commit") commit(s, inventory);
      await restart(kv, outside, now);
      assert.equal(s.byKey(id), undefined);
      assert.equal(inventory.lookup(id, now).receipt?.owner, id === "owner");
    }
    assert.deepEqual(
      [...kv.rows.keys()].filter((key) => key.includes("removed/")),
      [],
    );
    const original = inventory.ownerReceipt("owner", now);
    assert.equal(original, get("check").last);
    assert.equal(inventory.ownerReceipt("owner", now + 60 * day - 1), original);
    assert.equal(inventory.ownerReceipt("owner", now + 60 * day), undefined);
    const changes = inventory.removals(cursor, now);
    assert.equal(changes.reconcile, false);
    assert.deepEqual(
      changes.rows.map((r) => [r.id, r.scope]),
      [
        ["visitor", "summary-only"],
        ["owner", "remove-all"],
      ],
    );
    assert.equal(inventory.removals(cursor, now + 61 * day).reconcile, true);
    const join = get("join");
    join.act("p", {
      kind: "join",
      conversation: "kept",
      call: "join",
      history: join.head.history,
      generation: 0,
    });
    commit(join, inventory);
    const revoke = get("unpair");
    revoke.revoke("p");
    commit(revoke, inventory);
    const next = inventory.rotate({ history: "recovered", time: 0, at: 0 });
    await restart(copy, outside, now + 30 * day);
    const restored = new Store(copy, now + 30 * day, "check");
    assert.equal(restored.head.history, next.history);
    assert.equal(restored.state("owner"), undefined);
    assert.equal(inventory.ownerReceipt("owner", restored.now), original);
    assert.equal(restored.state("visitor")!.chat.summary!.need, summary.need);
    assert.equal(restored.state("visitor")!.key, undefined);
    assert.equal(restored.state("kept")!.chat.answered_by, "answerer");
    assert.equal(restored.phone("p"), false);
    assert.equal(restored.phone("q"), true);
    const messages = restored.replay(0).filter((e) => e.message);
    assert.equal(messages.length, 1);
    assert.equal(messages[0].message!.text, visitor.text);
    const decisions = inventory.decisions(ids);
    const rows = verify(decisions, next, ids);
    assert.deepEqual(
      rows.map((r) => r.survivor?.scope ?? "remove-all"),
      ["summary-only", "remove-all", "keep"],
    );
    for (const bad of [
      { ...decisions, rows: [] },
      { ...decisions, rows: rows.slice(1) },
      { ...decisions, rows: [rows[0], rows[0], rows[2]] },
      { ...decisions, head: { ...next, revision: 0 } },
    ])
      assert.throws(() => verify(bad, next, ids));
    assert.equal(consistent(inventory.lookup("kept", now), next, null), false);
    expire(outside, now + 61 * day);
    assert.deepEqual(inventory.decisions(ids), decisions);
    assert.equal(inventory.removals({ ...cursor, history: next.history }, now + 61 * day).reconcile, true);
    for (const id of ids.slice(0, 2)) {
      const result = inventory.lookup(id, now + 61 * day);
      assert.equal(result.receipt, undefined);
      assert.ok(consistent(result, next, null));
    }
    assert.deepEqual([...outside.list({ prefix: "deleted/" })], []);
  }
});

// The fixture's first message supports its fact, but only the optional reply answer supplies email.
function withReply(s: Store) {
  const job = eligible(s.state("chat")!, s.head.history, s.now)!;
  assert.ok(s.answer(job, "ai", "If you want a reply, what email address or phone number should we use?"));
  assert.equal(
    s.say("chat", undefined, { ...visitor, id: "reply", text: summary.email! }, "ready").kind,
    "done",
  );
  const next = eligible(s.state("chat")!, s.head.history, s.now)!;
  assert.ok(
    s.answer(next, "review", "Is this right?", {
      kind: "owner",
      step: 20,
      answers: { 3: visitor.id, 19: "reply" },
    }),
  );
  return next;
}

test("AC-app-111/136: withdrawal while joined removes the reply destination even without another guide turn", async () => {
  const { begin, get, inventory } = service();
  await begin("chat");
  const s = get("withdraw");
  assert.ok(s.summary(withReply(s), summary));
  s.act("p", { kind: "join", history: s.head.history, generation: 0, call: "join", conversation: "chat" });
  commit(s, inventory);
  assert.equal(
    s.say("chat", undefined, { ...visitor, id: "withdraw", text: "Please don’t email me." }, "ready").kind,
    "done",
  );
  const state = s.state("chat")!;
  assert.equal(state.agent!.answers[19], null);
  assert.equal(state.chat.summary!.email, undefined);
  assert.equal(state.chat.summary!.reply_by, undefined);
  assert.equal(state.chat.summary!.version, 2);
});

test("AC-app-111: grounded summary, two-phone mark reversal, stale version and due day", async () => {
  const { begin, get } = service();
  await begin("chat", "sender", now, `${visitor.text} ${summary.email}`);
  const s = get("summary");
  const job = withReply(s);
  assert.ok(
    s.summary(job, {
      ...summary,
      phone: "12345",
      facts: [...summary.facts, { ...summary.facts[0], message_id: "ai" }],
    }),
  );
  const before = s.state("chat")!.chat.summary!;
  assert.deepEqual(before, summary);
  const mark = {
    kind: "mark",
    as: "replied",
    version: 1,
    at: now,
    call: "one",
    conversation: "chat",
    history: s.head.history,
  } as const;
  const receipt = s.act("p", mark);
  assert.equal(s.state("chat")!.chat.summary!.replied_at, now);
  s.act("q", { ...mark, version: 2, call: "two", replied: false });
  assert.deepEqual(s.act("p", mark), receipt);
  assert.equal(s.act("p", { ...mark, call: "old" }).kind, "refused");
  assert.deepEqual(s.state("chat")!.chat.summary, { ...summary, version: 3 });
});

test("AC-app-103/111: marks follow the surviving summary through erasure and recovery only", async () => {
  for (const restore of [false, true])
    for (const openFirst of [false, true]) {
      const { get, begin, kv, inventory, outside } = service();
      await begin("chat");
      const s = get("marks");
      const base = { kind: "mark", conversation: "chat", history: s.head.history, at: now } as const;
      const opened = { ...base, call: "open", as: "opened", version: openFirst ? 0 : 3 } as const;
      const set = { ...base, call: "set", as: "replied", version: 1 } as const;
      const clear = { ...set, call: "clear", replied: false, version: 2 };
      if (openFirst) s.act("p", opened);
      const beforeSummary = openFirst && restore ? kv.copy() : undefined;
      assert.ok(s.summary(eligible(s.state("chat")!, s.head.history, now)!, summary));
      s.act("p", set);
      s.act("q", clear);
      if (!openFirst) s.act("p", opened);
      const image = kv.copy();
      s.erase("chat", "visitor", false);
      commit(s, inventory);
      if (restore) {
        inventory.rotate({ history: "restored", time: 0, at: 0 });
        await restart(image, outside, now + day);
        if (beforeSummary) {
          await restart(beforeSummary, outside, now + day);
          assert.deepEqual([...beforeSummary.list({ prefix: "detail/chat/" })], []);
          assert.deepEqual([...beforeSummary.list({ prefix: "event/" })], []);
        }
      }
      const after = new Store(restore ? image : kv, now + day, "owner");
      const events = openFirst ? ["opened", "replied"] : ["replied", "opened"];
      if (!restore) events.push("messages-deleted");
      assert.deepEqual(
        after.replay(2).map((e) => e.event),
        events,
      );
      assert.equal(after.state("chat")!.chat.new, false);
      for (const [phone, frame, n] of [
        ["p", opened, openFirst ? 3 : 6],
        ["p", set, openFirst ? 5 : 4],
        ["q", clear, openFirst ? 6 : 5],
      ] as const)
        assert.deepEqual(after.act(phone, frame), { kind: "done", call: frame.call, n });
      assert.deepEqual(after.emitted, []);
      assert.equal(after.state("chat")!.chat.summary!.replied_at, undefined);
      after.erase("chat", "forget", true);
      commit(after, inventory);
      assert.deepEqual(after.act("p", set), { kind: "refused", call: "set", why: "deleted" });
      assert.deepEqual([...after.kv.list({ prefix: "detail/chat/" })], []);
      assert.deepEqual(
        after.replay(0).map((e) => e.event),
        ["conversation-deleted"],
      );
    }
});

test("AC-app-127/132/137: strict windows, live sessions and owner requests", async () => {
  const { get, begin, kv } = service();
  for (let i = 0; i < 10; i++) {
    const t = now + Math.floor(i / 3) * 60 * minute;
    assert.equal(await begin(`c${i}`, "sender", t), "done");
    if (i === 2 || i === 9) assert.equal(await begin("extra", "sender", t), "refused");
    get("close", t).end(`c${i}`);
  }
  expire(kv, now + 2 * day);
  assert.equal([...kv.list({ prefix: "start/" })][0], undefined);
  assert.equal(await begin("again", "sender", now + 2 * day), "done");
  const all = service();
  for (let i = 0; i < 60; ++i) {
    if (i > 0 && i % 20 === 0) {
      assert.equal(await all.begin("blocked"), "refused");
      for (let j = i - 20; j < i; j++) all.get("end").end(`c${j}`);
    }
    assert.equal(await all.begin(`c${i}`), "done");
  }
  all.get("end").end("c59");
  assert.equal(await all.begin("daily"), "refused");
  assert.equal(await all.begin("daily", "daily", now + day), "done");
  const live = service();
  const counts = await traffic(live.kv, now, { sender: "chat", previous: "chat" }, "late");
  await live.begin("chat");
  for (let i = 1; i <= 40; ++i) {
    const t = now + Math.floor((i - 1) / 12) * minute;
    const s = live.get(`answer${i}`, t);
    if (i > 1) assert.equal(s.say("chat", counts, { ...visitor, id: `v${i}` }, "ready").kind, "done");
    const job = eligible(s.state("chat")!, s.head.history, s.now)!;
    assert.equal(s.answer(job, `a${i}`, reply), true);
    if (i === 12)
      assert.deepEqual(s.say("chat", counts, { ...visitor, id: "over" }, "ready"), {
        kind: "refused",
        call: "over",
        why: "too-many",
      });
  }
  assert.equal(
    live.get("hard", now + 5 * minute).say("chat", counts, { ...visitor, id: "v41" }, "ready").kind,
    "refused",
  );
  live.kv.put("open", false);
  const s = live.get("later", now + day);
  assert.equal(s.site("limit").cause, "limit");
  assert.equal(s.site("ready").cause, "turned-off");
  s.idle();
  assert.equal(s.say("chat", counts, { ...visitor, id: "late" }, "ready").kind, "refused");
  live.kv.put("open", true);
  assert.equal(s.say("chat", counts, { ...visitor, id: "late" }, "ready").kind, "done");
});

test("AC-app-132: 200 visible events cap an unjoined chat even without a guide reply", async () => {
  const { begin, get, inventory } = service();
  await begin("chat");
  const send = (n: number, id = `m${n}`) =>
    get(`send-${n}`, now + n * 6000).say("chat", undefined, { ...visitor, id }, "ready");
  for (let n = 2; n <= 200; n++) assert.equal(send(n).kind, "done");
  assert.deepEqual(send(201), { kind: "refused", call: "m201", why: "at-limit" });
  assert.deepEqual(send(201, "m200"), { kind: "done", call: "m200", n: 200 });
  const store = get("join", now + 202 * 6000);
  const common = { conversation: "chat", history: "launch" };
  store.act("p", { ...common, kind: "join", call: "join", generation: 0 });
  commit(store, inventory);
  assert.equal(send(203).kind, "done");
  const leave = get("leave", now + 204 * 6000);
  leave.act("p", { ...common, kind: "leave", call: "leave", generation: 1 });
  commit(leave, inventory);
  assert.equal(send(205).kind, "refused");
  assert.equal(leave.state("chat")!.local, 203);
});

test("AC-app-107: case-fold expansions match in both directions at the original excerpt position", async () => {
  const forms = ["Straße", "STRAẞE", "STRASSE"];
  const prefix = "Wir möchten die Größe der Lieferung ändern. Bitte schicken Sie das Paket an die ";
  const suffix = " am Bahnhof und bestätigen Sie uns den neuen Liefertermin per E-Mail.";
  for (const form of forms) {
    const { begin, get } = service();
    const text = prefix + form + suffix;
    await begin("chat", "sender", now, text);
    for (const query of forms) {
      const { frame } = await page(get("lookup"), "p", {
        kind: "search-messages",
        call: random(),
        history: "launch",
        query,
      });
      assert.equal(frame.kind, "message-matches");
      assert.deepEqual(
        frame.hits.map((h) => h.excerpt),
        [text.slice(prefix.length - 40, prefix.length + 40)],
        `${form} / ${query}`,
      );
    }
  }
});

test("AC-app-107/114: snapshot search past 2,500, no stale results or retained query", async () => {
  const { get, begin, inventory, kv } = service();
  const phrase = "Résumé de l’équipe 東京 702-555-0123 ΟΣ";
  const query = "resume 東京 7025550123 σ";
  for (let i = 0; i <= 2500; i++) {
    const t = now + i * day;
    assert.equal(await begin(`chat-${i}`, `s-${i}`, t, i === 0 ? phrase : visitor.text), "done");
    get("end", t).end(`chat-${i}`);
    expire(kv, t);
  }
  const t = now + 2500 * day;
  const start = { kind: "search-messages", call: "older", query, history: "launch" } as const;
  const first = await page(get("page1", t), "p", start);
  assert.equal(first.frame.kind, "message-matches");
  assert.equal(first.frame.more, true);
  assert.deepEqual(first.frame.hits, []);
  const read = (c: SearchState, call: string) => ({
    ...start,
    call,
    before: c.next!.token,
    snapshot: c.next!.snapshot,
  });
  assert.ok(first.state?.next);
  const follow = read(first.state, "next");
  assert.equal((await page(get("bad", t), "q", follow, first.state)).frame.kind, "refused");
  assert.equal((await page(get("old", t + 10 * minute), "p", follow, first.state)).frame.kind, "refused");
  for (const invalid of [
    { query: "edited" },
    { snapshot: undefined },
    { before: undefined },
    { call: start.call },
  ])
    assert.equal(
      (await page(get("wrong", t), "p", { ...follow, ...invalid }, first.state)).frame.kind,
      "refused",
    );
  assert.deepEqual((await page(get("lost", t), "p", start, first.state)).frame, first.frame);
  assert.equal(
    get("late-message", t + minute).say(
      "chat-0",
      await traffic(kv, t + minute, { sender: "again", previous: "again" }, "late-message"),
      { ...visitor, id: "later", text: reply },
      "ready",
    ).kind,
    "done",
  );
  const hits = [];
  let at: SearchState = first.state,
    pages = 1,
    request = follow;
  while (at.next) {
    request = read(at, `page-${++pages}`);
    const result = await page(get(request.call, t + minute), "p", request, at);
    assert.equal(result.frame.kind, "message-matches");
    hits.push(...result.frame.hits);
    at = result.state!;
    assert.ok(pages < 200);
  }
  assert.deepEqual(
    (await page(get("lost-page", t + minute), "p", request, at)).frame.kind,
    "message-matches",
  );
  assert.deepEqual(
    hits.map((h) => h.conversation),
    ["chat-0"],
  );
  assert.equal(hits[0].last_message_at, now);
  const s = get("erase", t + minute);
  s.erase("chat-0", "owner", true);
  commit(s, inventory);
  const last = await page(s, "p", request, at);
  assert.equal(last.frame.kind, "message-matches");
  assert.deepEqual(last.frame.hits, []);
  const revoke = get("revoke", t + minute);
  revoke.revoke("p");
  commit(revoke, inventory);
  assert.equal((await page(s, "p", request, at)).frame.kind, "refused");
  assert.ok(!JSON.stringify([...kv.rows]).includes(query));
  console.log(`AC-app-107: ${pages} bounded pages; only hit in chat 2501, absent after erasure`);
});

async function makePair(kv: Memory, code: string) {
  const keys = await newKeys(),
    other = await newKeys();
  const device = {
    installation: random(),
    signing: encode(await crypto.subtle.exportKey("raw", keys.publicKey)),
    alert: encode(await crypto.subtle.exportKey("raw", other.publicKey)),
    service: "apple" as const,
    address: random(),
    name: "Office",
    app: "1",
  };
  return async (at: number, changes: Partial<typeof device> = {}): Promise<PairRequest> => {
    const token = challenge(kv, at);
    const data = { ...device, ...changes };
    const signed = [token, site, await fingerprint(code), ...Object.values(data)];
    const signature = encode(
      await crypto.subtle.sign(
        { name: "ECDSA", hash: "SHA-256" },
        keys.privateKey,
        bytes(JSON.stringify(signed)),
      ),
    );
    return { challenge: token, code, ...data, signature };
  };
}
function newKeys() {
  return crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
}

test("AC-app-112: the full wait starts at the fifth mistake across either pairing period", async () => {
  for (const edge of ["2026-12-31T12:00:00Z", "2027-01-01T00:00:00Z"])
    for (const offset of [-1, 0, 1]) {
      const { kv } = initial();
      const fifth = Date.parse(edge) + offset,
        first = fifth - 9 * minute,
        secret = random(),
        ticket = await issueTicket("192.0.2.43", secret, first);
      const tags = async (t: number) => (await identify(ticket, secret, t))!.pairing;
      await issue(kv, first);
      const wrong = await makePair(kv, random());
      for (const at of [first, first, first, first, fifth])
        assert.deepEqual(await pair(kv, at, await tags(at), await wrong(at)), { error: "code" });
      const fresh = await issue(kv, fifth + minute),
        proof = await makePair(kv, fresh.code!);
      const release = fifth + 10 * minute;
      for (const at of [fifth + minute, release - 1])
        assert.deepEqual(await pair(kv, at, await tags(at), await proof(at)), { error: "too-many" });
      assert.ok("phone" in (await pair(kv, release, await tags(release), await proof(release))));
    }
});

test("AC-app-112/125/126: pairing receipt bound to link, keys, installation, request and original expiry", async () => {
  const { kv } = initial();
  kv.delete("phone/p");
  kv.delete("phone/q");
  const link = await issue(kv, now);
  assert.ok(link.code);
  const proof = await makePair(kv, link.code);
  for (let i = 0; i < 6; i++) {
    const bad = { ...(await proof(now)), code: random() };
    assert.deepEqual(await pair(kv, now, ["first"], bad), { error: i < 5 ? "code" : "too-many" });
  }
  assert.deepEqual(await pair(kv, now, ["first"], await proof(now)), { error: "too-many" });
  const receipt = await pair(kv, now, ["second"], await proof(now));
  assert.ok("phone" in receipt);
  const contender = await makePair(kv, link.code);
  for (const frame of [
    await contender(now),
    await proof(now, { address: random() }),
    await proof(now, { installation: random() }),
    await proof(now, { app: "2" }),
    await proof(now, { name: "Replacement" }),
  ]) {
    assert.deepEqual(await pair(kv, now, ["other"], frame), { error: "code" });
  }
  for (let i = 1; i < 5; i++) kv.put(`phone/paired-${i}`, kv.get(`phone/${receipt.phone}`));
  assert.deepEqual(await pair(kv, link.expires - 1, ["second"], await proof(link.expires - 1)), receipt);
  assert.deepEqual(await pair(kv, link.expires, ["second"], await proof(link.expires)), { error: "code" });
  assert.equal([...kv.list({ prefix: "phone/" })].length, 5);
  assert.deepEqual(await issue(kv, link.expires), { error: "full" });
  kv.delete("phone/paired-1");
  const replacement = await issue(kv, link.expires);
  assert.ok(replacement.code);
  const replaced = await makePair(kv, replacement.code);
  await issue(kv, link.expires);
  assert.deepEqual(await pair(kv, link.expires, ["first"], await replaced(link.expires)), { error: "code" });
});

// AC-app-134: the launch table prices 8,192 input and 1,024 output tokens.
const summaryCost = 3_686_400;
const funds = { ...siteShare, verifiedUntil: now + 90 * day };
const attempt: Attempt = {
  id: 1,
  chat: "chat",
  sender: "sender",
  localSender: "local",
  identifiedAt: Date.parse("2026-12-29T12:00:00Z"),
  kind: "summary",
};

test("AC-app-123/134: check both sender clocks again when admitting or reserving", async () => {
  for (const edge of ["2027-01-01T00:00:00Z", "2027-01-01T08:00:00Z", "2026-11-02T07:00:00Z"]) {
    const at = Date.parse(edge),
      secret = random(),
      ticket = await issueTicket("192.0.2.43", secret, at - 1);
    for (const offset of [-1, 0, 1]) {
      const a = { ...attempt, ...(await identify(ticket, secret, at + offset))! };
      for (const delay of [0, 1, 2]) {
        const kv = new Memory(),
          ledger = new Ledger(kv, at + offset + delay);
        kv.put("funding", funds);
        const stale = offset < 0 && offset + delay >= 0;
        assert.equal(ledger.status(true, a), stale ? "limit" : "ready", edge);
        assert.equal(ledger.reserve(a), !stale, edge);
        if (stale) assert.deepEqual([...kv.rows.keys()], ["funding"]);
      }
    }
  }
});

test("AC-app-123/134/137: inactive totals expire while late and ambiguous charges stay covered", () => {
  const start = Date.parse("2026-12-31T23:59:59.999Z");
  const kv = new Memory(),
    ledger = new Ledger(kv, start);
  kv.put("funding", funds);
  const first = { ...attempt, identifiedAt: start };
  assert.ok(ledger.reserve(first));
  assert.ok(ledger.settle(1, summaryCost));
  assert.ok(ledger.reserve({ ...first, id: 2, kind: "summary" }));
  assert.ok(ledger.reserve({ ...first, id: 3, chat: "other", kind: "probe" }));
  const totals = () =>
    [...kv.rows.keys()].filter((key) => /^(day|month|crossed|submitted)\//.test(key)).sort();
  ledger.now = start + 1;
  expire(kv, ledger.now);
  const pacific = ["day/p/2026-12-31", "month/p/2026-12", "submitted/day/p/2026-12-31"];
  assert.deepEqual(totals(), pacific);
  assert.equal(ledger.settle(3, null), false);
  assert.ok(ledger.settle(2, summaryCost));
  assert.deepEqual(
    totals(),
    [...pacific, "crossed/day/u/2027-01-01", "day/u/2027-01-01", "month/u/2027-01"].sort(),
  );
  ledger.now = Date.parse("2027-02-01T08:00:00Z");
  expire(kv, ledger.now);
  assert.deepEqual(totals(), []);
  assert.equal(kv.get("held"), summaryCost);
  assert.equal(kv.get("submitted"), summaryCost);
  assert.ok(ledger.settle(3, summaryCost));
  assert.deepEqual(totals(), [
    "crossed/day/p/2027-02-01",
    "crossed/day/u/2027-02-01",
    "day/p/2027-02-01",
    "day/u/2027-02-01",
    "month/p/2027-02",
    "month/u/2027-02",
  ]);
  assert.equal(kv.get("held"), 0);
  assert.equal(kv.get("submitted"), 0);
});

test("AC-app-123/134: five minutes without a receipt spends the full hold once, not every sender’s next day", () => {
  for (const at of ["2026-12-31T20:00Z", "2026-12-31T23:58Z", "2027-01-01T07:58Z"])
    for (const probes of [false, true])
      for (const deleted of [false, true]) {
        const start = Date.parse(at);
        const kv = new Memory();
        const ledger = new Ledger(kv, start);
        assert.ok(ledger.approve({ ...funds, verifiedUntil: start + 3 * day }));
        // Two chats or two sets of service checks near the five-cent ceiling each.
        for (const chat of ["first", "second"]) {
          const payer = { ...attempt, chat, identifiedAt: start };
          if (!probes) assert.ok(ledger.provide(payer));
          for (let n = 0; n < 13; n++)
            assert.ok(ledger.reserve({ ...payer, id: ledger.next, kind: probes ? "probe" : "summary" }));
          if (deleted) ledger.forget(chat);
          ledger.now++;
        }
        const batch = 13 * summaryCost;
        for (const delta of [-1, 0, 1]) {
          ledger.now = start + 5 * minute + delta;
          const next = ledger.closeUnconfirmed();
          assert.equal(next, delta === 1 ? Infinity : ledger.now + 1);
          assert.equal(kv.get("held"), (1 - delta) * batch);
          assert.equal(kv.get<{ balance: number }>("funding")!.balance, funds.balance - (1 + delta) * batch);
        }
        assert.equal(ledger.settle(1, 1), false, "a late receipt cannot give money back");
        assert.equal(ledger.closeUnconfirmed(), Infinity);
        assert.equal(kv.get("submitted"), 0);
        assert.equal([...kv.list({ prefix: "crossed/" })].length, 0);
        for (const prefix of ["month/", "day/"])
          assert.deepEqual(
            [...kv.list<{ value: number }>({ prefix })].map(([, row]) => row.value),
            [2 * batch, 2 * batch],
          );
        ledger.now = start + day;
        assert.equal(
          ledger.status(true, { sender: "new", localSender: "new", identifiedAt: ledger.now }),
          "ready",
        );
      }
});

test("AC-app-108/123/134: one-use holds across UTC and Pacific windows, deletion and retry", () => {
  for (const edge of ["2026-12-31T23:59:59.999Z", "2027-01-01T07:59:59.999Z"]) {
    const t = Date.parse(edge),
      kv = new Memory(),
      ledger = new Ledger(kv, t);
    const initial = { ...attempt, identifiedAt: t };
    assert.equal(ledger.reserve(initial), false);
    kv.put("funding", { ...funds, allowance: funds.credit - 1 });
    assert.equal(ledger.reserve(initial), false);
    kv.put("funding", funds);
    assert.equal(ledger.reserve(initial), true);
    assert.equal(ledger.reserve(initial), false);
    assert.equal(kv.get("held"), summaryCost);
    assert.equal(ledger.settle(1, null), false);
    ledger.now += 1;
    assert.equal(ledger.reserve({ ...attempt, identifiedAt: ledger.now, id: 2, kind: "summary" }), true);
    assert.equal(kv.get("held"), summaryCost + summaryCost);
    assert.equal(ledger.settle(1, summaryCost - 1), true);
    assert.equal(ledger.settle(1, 0), false);
    const periods = [...kv.list<{ value: number }>({ prefix: "month/" })];
    assert.equal(periods.length, 2);
    assert.ok(periods.every(([, total]) => total.value === summaryCost - 1));
    ledger.forget("chat");
    assert.equal(kv.get("held"), summaryCost);
    assert.equal(ledger.settle(2, summaryCost + 1), false);
    assert.equal(ledger.status(false), "trouble");
  }
});

test("AC-app-108/123/134: both sides of each independent inference cap", () => {
  const t = Date.parse("2026-12-29T12:00:00Z");
  const cost = summaryCost;
  const cases: [string, number][] = [
    ["day/u/2026-12-29", 400_000_000],
    ["day/p/2026-12-29", 400_000_000],
    ["cost/chat", 50_000_000],
    ["charged/day/u/2026-12-29/sender", 100_000_000],
    ["charged/day/p/2026-12-29/local", 100_000_000],
  ];
  for (const [key, limit] of cases)
    for (const delta of [-1, 0, 1]) {
      const kv = new Memory(),
        ledger = new Ledger(kv, t);
      kv.put("funding", funds);
      const used = limit - cost + delta;
      if (key.startsWith("charged/")) {
        kv.put(key, { value: "debit/previous", until: t + day });
        kv.put("debit/previous", { value: used, until: t + day });
      } else if (key.startsWith("cost/")) kv.put(key, used);
      else expiring(kv, key, used, t + day);
      assert.equal(ledger.reserve(attempt), delta <= 0, `${key}: ${delta}`);
      if (delta > 0) assert.equal(kv.get("held"), undefined);
    }
});

test("AC-app-123/134: verified credit sets the monthly limit and reserves its last tenth for finishes", () => {
  const t = attempt.identifiedAt;
  const cost = summaryCost;
  const verifiedUntil = t + 10 * day;
  for (const [zone, reset] of [
    ["u", "2027-01-01T00:00Z"],
    ["p", "2027-01-01T08:00Z"],
  ] as const)
    for (const base of [1_000_000_000, siteShare.credit])
      for (let remainder = 0; remainder < 10; remainder++) {
        const credit = base - remainder;
        const starts = Math.floor((credit * 9) / 10);
        for (const start of [true, false])
          for (const delta of [-1, 0, 1]) {
            const kv = new Memory();
            const ledger = new Ledger(kv, t);
            const used = (start ? starts : credit) - cost + delta;
            assert.ok(ledger.approve({ ...siteShare, credit, balance: credit, verifiedUntil }));
            expiring(kv, `month/${zone}/2026-12`, used, Date.parse(reset));
            if (!start) kv.put("cost/chat", 1);
            assert.equal(ledger.status(start, attempt), delta > 0 ? "limit" : "ready");
            assert.equal(ledger.reopens(), start && delta <= 0 ? undefined : Date.parse(reset));
            assert.equal(ledger.reserve(attempt), delta <= 0);
          }
        const kv = new Memory();
        const ledger = new Ledger(kv, t);
        assert.ok(ledger.approve({ ...siteShare, credit, balance: credit - starts, verifiedUntil }));
        expiring(kv, `month/${zone}/2026-12`, starts, Date.parse(reset));
        kv.put("cost/chat", 1);
        assert.equal(ledger.reserve({ ...attempt, kind: "probe" }), false);
        assert.equal(ledger.reserve(attempt), true);
      }
  const ledger = new Ledger(new Memory(), t);
  assert.ok(ledger.approve({ ...siteShare, balance: cost - 1, verifiedUntil }));
  assert.equal(ledger.reserve(attempt), false);
  assert.equal(ledger.reopens(), undefined);
});

test("AC-app-107/114: lost search response retries at the same snapshot, never from saved snippets", async () => {
  const { begin, get, inventory } = service();
  await begin("original");
  const frame = { kind: "search-messages", call: "query", query: "paper", history: "launch" } as const;
  const result = await page(get("first"), "p", frame);
  assert.equal(result.frame.kind, "message-matches");
  assert.equal(result.frame.hits.length, 1);
  await begin("later");
  const retry = await page(get("again"), "p", frame, result.state);
  assert.deepEqual(retry.frame, result.frame);
  const s = get("remove");
  s.erase("original", "remove", true);
  commit(s, inventory);
  const erased = await page(get("final"), "p", frame, result.state);
  assert.equal(erased.frame.kind, "message-matches");
  assert.deepEqual(erased.frame.hits, []);
});

test("AC-app-126/137: revocation acknowledgement is bound to the installation and does not renew retention", () => {
  const { get, inventory, outside } = service();
  const s = get("lost");
  s.revoke("p", "receipt");
  commit(s, inventory);
  assert.equal(inventory.emptied("q", "receipt", now), false);
  assert.equal(inventory.emptied("p", "unrelated", now), false);
  assert.equal(inventory.emptied("p", "receipt", now + day), true);
  assert.equal(inventory.emptied("p", "receipt", now + 60 * day), false);
  expire(outside, now + 60 * day);
  assert.equal(outside.get("revoked/p"), undefined);
});

test("AC-app-123/134: consuming a reserved summary after rollover charges the active sender only once", () => {
  const t = Date.parse("2026-12-31T23:59:59.999Z");
  const kv = new Memory(),
    ledger = new Ledger(kv, t);
  kv.put("funding", funds);
  assert.equal(ledger.provide({ ...attempt, identifiedAt: t }), true);
  ledger.now = t + 1;
  const next = { ...attempt, identifiedAt: ledger.now, id: 1, kind: "summary", sender: "tomorrow" } as const;
  assert.equal(ledger.reserve(next), true);
  assert.equal(ledger.settle(1, summaryCost - 1), true);
  const utc = debit(kv, "charged/day/u/2027-01-01/tomorrow");
  const local = debit(kv, "charged/day/p/2026-12-31/local");
  assert.equal(utc?.value, summaryCost - 1);
  assert.equal(local?.value, summaryCost - 1);
});

function debit(kv: Memory, key: string) {
  const account = kv.get<{ value: string }>(key);
  return account && kv.get<{ value: number }>(account.value);
}

test("AC-app-127: quiet deadline holds before a delayed alarm for both owners", async () => {
  for (const joined of [true, false])
    for (const delta of [-1, 0, 1]) {
      const { begin, get, inventory, kv } = service();
      await begin("chat");
      const job = eligible(get("inspect").state("chat")!, "launch", now)!;
      if (joined) {
        const j = get("take");
        j.act("p", { kind: "join", call: "take", history: "launch", generation: 0, conversation: "chat" });
        commit(j, inventory);
      }
      kv.put("open", false);
      const s = get("edge", now + 10 * minute + delta);
      const counts = await traffic(kv, s.now, { sender: "chat", previous: "chat" }, "edge");
      assert.equal(s.accepts(s.state("chat"), counts, "ready"), delta < 0);
      assert.equal(s.answer(job, "reply", reply), delta < 0 && !joined);
      assert.equal(
        s.say("chat", counts, { ...visitor, id: "late" }, "ready").kind,
        delta < 0 ? "done" : "refused",
      );
      assert.equal(s.state("chat")!.chat.status, delta < 0 ? "live" : "ended");
    }
});

test("AC-app-111/103: only an accepted human message has a Send receipt and cancels the due day", async () => {
  const { begin, get, inventory } = service();
  await begin("chat", "sender", now, `${visitor.text} ${summary.email}`);
  const s = get("answer");
  const job = withReply(s);
  assert.ok(s.summary(job, summary));
  const common = { history: "launch", conversation: "chat" };
  s.act("p", { ...common, kind: "join", call: "join", generation: 0 });
  commit(s, inventory);
  const send = {
    ...common,
    kind: "say-phone",
    call: "send",
    generation: 1,
    until: now + 2 * minute,
    id: "human",
    text: reply,
  } as const;
  for (const id of [visitor.id, "ai"]) assert.equal(s.act("p", { ...send, id }).kind, "refused");
  assert.equal(s.state("chat")!.chat.summary!.reply_by, summary.reply_by);
  const before = s.last;
  const receipt = s.act("p", send);
  assert.deepEqual(receipt, { kind: "done", call: send.call, n: before + 1 });
  assert.deepEqual(s.act("p", { ...send, call: "retry" }), { ...receipt, call: "retry" });
  assert.equal(s.act("p", { ...send, text: visitor.text }).kind, "refused");
  assert.equal(s.act("q", { ...send, text: visitor.text }).kind, "refused");
  assert.equal(s.state("chat")!.chat.summary!.reply_by, undefined);
  const events = s.replay(before) as import("../chat/generated/message_format.ts").Event[];
  assert.deepEqual(
    events.map((e) => e.event),
    ["message", "summary"],
  );
  assert.equal(events[1].summary!.version, 2);
  assert.equal(events[1].summary!.reply_by, undefined);
  for (const replied of [true, false]) {
    assert.equal(
      s.act("q", {
        ...common,
        kind: "mark",
        as: "replied",
        call: `mark-${replied}`,
        version: replied ? 2 : 3,
        at: now,
        replied,
      }).kind,
      "done",
    );
    assert.equal(s.state("chat")!.chat.summary!.reply_by, undefined);
  }
});

test("AC-app-112/132/137: existing and fresh sockets share rolling windows across both midnights", async () => {
  for (const edge of ["2026-12-31T23:59:59.999Z", "2027-01-01T07:59:59.999Z"]) {
    const at = Date.parse(edge),
      secret = random();
    const ticket = await issueTicket("2001:db8::12", secret, at);
    const other = await issueTicket("2001:0db8:0:0::67", secret, at + 1);
    const tags = (await identify(ticket, secret, at))!,
      next = (await identify(ticket, secret, at + 1))!;
    assert.deepEqual(next, await identify(other, secret, at + 1));
    assert.equal(tags.sender === next.sender, edge.includes("07:59"));
    assert.equal(tags.localSender === next.localSender, edge.includes("23:59"));
    assert.equal(await identify(ticket, secret, at + day), undefined);
    const { kv, get, inventory } = service();
    for (let i = 0; i < 4; i++) {
      const t = at + Number(i === 3),
        s = get(`chat${i}`, t);
      const counts = await traffic(kv, t, i === 3 ? next : tags, s.operation);
      assert.equal(s.say(s.operation, counts, visitor, "ready").kind, i === 3 ? "refused" : "done");
      commit(s, inventory);
    }
    const link = await issue(kv, at);
    const proof = await makePair(kv, link.code!);
    for (let i = 0; i < 5; i++)
      assert.deepEqual(await pair(kv, at, tags.pairing, { ...(await proof(at)), code: random() }), {
        error: "code",
      });
    assert.deepEqual(await pair(kv, at + 1, next.pairing, await proof(at + 1)), { error: "too-many" });
    assert.deepEqual(await pair(kv, at + 10 * minute, next.pairing, await proof(at + 10 * minute)), {
      error: "code",
    });
    expire(kv, at + day);
    assert.deepEqual([...kv.list({ prefix: "start/" })], []);
  }
});

test("AC-app-123/134: unused summary debits release on forget or reassignment, never a submitted hold", () => {
  for (const forget of [false, true])
    for (const sameUTC of [false, true])
      for (const samePacific of [false, true]) {
        const kv = new Memory(),
          ledger = new Ledger(kv, Date.parse("2026-12-29T12:00:00Z"));
        kv.put("funding", funds);
        assert.ok(ledger.reserve(attempt));
        assert.ok(ledger.provide(attempt));
        if (forget) ledger.forget(attempt.chat);
        else
          assert.ok(
            ledger.reserve({
              ...attempt,
              id: 2,
              kind: "summary",
              sender: sameUTC ? "sender" : "different",
              localSender: samePacific ? "local" : "other",
            }),
          );
        assert.equal(
          debit(kv, "charged/day/u/2026-12-29/sender")?.value,
          summaryCost + (!forget && sameUTC ? summaryCost : 0),
        );
        assert.equal(
          debit(kv, "charged/day/p/2026-12-29/local")?.value,
          summaryCost + (!forget && samePacific ? summaryCost : 0),
        );
        ledger.forget(attempt.chat);
        assert.equal(kv.get("held"), summaryCost + (forget ? 0 : summaryCost));
        assert.ok(ledger.settle(1, summaryCost - 1));
        assert.equal(kv.get("held"), forget ? 0 : summaryCost);
      }
});

test("AC-app-134/137: 25-hour Pacific date keeps settled costs after a fixed tag expiry", async () => {
  const start = Date.parse("2026-11-01T07:00:00Z"),
    secret = random(),
    kv = new Memory(),
    ledger = new Ledger(kv, start);
  kv.put("funding", { ...funds, verifiedUntil: start + 2 * day });
  const tags = async (t: number) => (await identify(await issueTicket("192.0.2.43", secret, t), secret, t))!;
  const first = await tags(start);
  for (let i = 1; i <= 14; i++) {
    ledger.now = start + (i - 1) * 60 * minute;
    const a = { ...attempt, ...first, chat: `chat-${i}`, id: ledger.next };
    assert.ok(ledger.reserve(a));
    assert.ok(ledger.settle(a.id, summaryCost));
    if (i < 14) {
      assert.ok(ledger.reserve({ ...a, kind: "summary", id: a.id + 1 }));
      assert.ok(ledger.settle(a.id + 1, summaryCost));
    }
  }
  ledger.now = start + day;
  const last = await tags(ledger.now);
  assert.notEqual(first.localSender, last.localSender);
  const next = { ...attempt, ...last, id: ledger.next };
  assert.equal(ledger.reserve(next), false, "no bypass if rotation alarm is delayed");
  await ledger.rotateTags();
  expire(kv, ledger.now);
  assert.ok(!JSON.stringify([...kv.rows]).includes(first.localSender));
  assert.ok(!JSON.stringify([...kv.rows]).includes(first.sender));
  assert.equal(ledger.reserve(next), false);
  assert.ok(ledger.reserve({ ...next, localSender: "unrelated" }));
  ledger.now += 60 * minute;
  assert.ok(ledger.reserve({ ...attempt, ...(await tags(ledger.now)), chat: "new-date", id: ledger.next }));
});

test("AC-app-107: overlapping pages keep the latest matching message, drop a deleted hit and reject the older cursor", async () => {
  const { get, begin, inventory } = service();
  for (let i = 0; i < 28; i++) {
    const id = `record-${i}`,
      t = now + i * day;
    assert.equal(await begin(id, id, t), "done");
    get("end", t).end(id);
  }
  const t = now + 28 * day;
  const start = { kind: "search-messages", call: "start", history: "launch", query: "paper" } as const;
  const first = await page(get("first", t), "p", start);
  assert.equal(first.frame.kind, "message-matches");
  assert.equal(first.frame.hits.length, 25);
  const next = { ...start, call: "continue", before: first.frame.before, snapshot: first.frame.snapshot };
  const newer = get("later", t);
  assert.equal(
    newer.say(
      "record-1",
      await traffic(newer.kv, t, { sender: "return", previous: "return" }, "later"),
      { ...visitor, id: "newer" },
      "ready",
    ).kind,
    "done",
  );
  const erased = get("remove", t);
  erased.erase("record-2", "remove", true);
  commit(erased, inventory);
  const second = await page(get("second", t), "p", next, first.state);
  assert.equal(second.frame.kind, "message-matches");
  assert.deepEqual(
    second.frame.hits.map((h) => [h.conversation, h.message_id]),
    [
      ["record-1", visitor.id],
      ["record-0", visitor.id],
    ],
  );
  assert.equal(
    (await page(get("late", t), "p", { ...next, call: "delayed" }, second.state)).frame.kind,
    "refused",
  );
  assert.deepEqual((await page(get("retry", t), "p", next, second.state)).frame, second.frame);
});
