// The form's rules on its real handler, with a stepped clock and an inbox that exists only here.
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { test } from "node:test";
import { mark, problems, type Typed } from "../site/contact.ts";
import { words } from "../site/words.ts";
import { contact } from "../worker/form.ts";
import type { Mail, OwnerMail } from "../worker/owner.ts";
import { Post } from "../worker/post.ts";

const second = 1000,
  minute = 60 * second,
  hour = 60 * minute;
const good: Typed = {
  name: "Sam Example",
  email: "sam@example.com",
  message: "Two people.\nOn laptops.",
};
const id = "5f0c2e4a-7a53-4a0e-9f0e-3b1d6c8a9e21";

/** Time moves only when a test says so, and every wait of the handler is known by the request that started it. */
class Clock {
  now = 1_798_540_000_000;
  private waits: { at: number; run: () => void; by?: object }[] = [];
  private readonly requests = new AsyncLocalStorage<object>();
  private readonly open = new Set<object>();

  constructor() {
    globalThis.setTimeout = ((run: () => void, time: number) =>
      this.after(time, run, this.requests.getStore())) as unknown as typeof setTimeout;
  }
  after(time: number, run: () => void, by?: object) {
    this.waits.push({ at: this.now + time, run, by });
  }
  /** Until every open request has answered or waits for a time. */
  private async settle() {
    const waiting = (request: object) => this.waits.some(({ by }) => by === request);
    do await new Promise(setImmediate);
    while ([...this.open].some((request) => !waiting(request)));
  }
  async start<T>(work: () => Promise<T>) {
    const request = {};
    const result: { value?: T } = {};
    this.open.add(request);
    const done = this.requests.run(request, work);
    void done.then((value) => (result.value = value)).finally(() => this.open.delete(request));
    await this.settle();
    return result;
  }
  async pass(time: number) {
    const end = this.now + time;
    for (;;) {
      const next = Math.min(...this.waits.map(({ at }) => at));
      if (next > end) break;
      this.now = next;
      const due = this.waits.filter(({ at }) => at === next);
      this.waits = this.waits.filter(({ at }) => at !== next);
      for (const { run } of due) run();
      await this.settle();
    }
    this.now = end;
  }
}

type Outcome = "accepts" | "refuses" | "accepts late" | "refuses late" | "accepts at the last moment";
/** The form's service in one running copy, and what its mail service does with the next mail. */
function service(clock: Clock) {
  const post = new Post(() => clock.now);
  const inbox: Mail[] = [];
  const mail = (outcome: Outcome): OwnerMail => ({
    send: (letter) =>
      new Promise((resolve, reject) => {
        const settle = () => {
          if (outcome.startsWith("refuses")) return reject(Error("Refused"));
          inbox.push(letter);
          resolve();
        };
        // Later than the form waits. The runtime ends the work 30 seconds after the answer at 5 seconds.
        if (outcome.endsWith("late")) clock.after(6 * second, settle);
        else if (outcome.endsWith("moment")) clock.after(35 * second, settle);
        else settle();
      }),
  });
  const send = (
    typed: Typed & { website?: string },
    outcome: Outcome,
    headers: Record<string, string> = {},
  ) => {
    const body = new FormData();
    for (const [name, value] of Object.entries({ website: "", ...typed })) body.set(name, value);
    const request = new Request("https://carthas.com/api/contact", {
      method: "POST",
      body,
      headers: { "Sec-Fetch-Site": "same-origin", "CF-Connecting-IP": "192.0.2.1", ...headers },
    });
    return contact(
      request,
      post,
      () => mail(outcome),
      () => {},
    );
  };
  return { inbox, send };
}

test("AC-UC-05-h-01: one id with the same words reaches the inbox at most once, in every order", async () => {
  const clock = new Clock();
  const outcomes = [
    "accepts",
    "refuses",
    "accepts late",
    "refuses late",
    "accepts at the last moment",
  ] as const;
  const steps = [...outcomes, second, 7 * second, 31 * second];
  let orders: (typeof steps)[] = [[]];
  let tried = 0;
  for (let length = 1; length <= 4; length++) {
    orders = orders.flatMap((order) => steps.map((step) => [...order, step]));
    for (const order of orders) {
      const { inbox, send } = service(clock);
      const answers: { value?: Response }[] = [];
      for (const step of order) {
        if (typeof step === "number") await clock.pass(step);
        else answers.push(await clock.start(() => send(good, step, { [mark]: id })));
      }
      await clock.pass(40 * second);
      assert.ok(inbox.length <= 1, `${inbox.length} mails: ${order.join(" > ")}`);
      const told = answers.map(({ value }) => value!.status);
      assert.ok(
        told.every((status) => status === 204 || status === 503),
        order.join(" > "),
      );
      if (told.includes(204)) assert.equal(inbox.length, 1, `no mail: ${order.join(" > ")}`);
      // A page that hears nothing good has to have a reason: nothing arrived, or it arrived too late.
      else
        assert.ok(
          !inbox.length ||
            order.some((step) => step === "accepts late" || step === "accepts at the last moment"),
          order.join(" > "),
        );
      tried++;
    }
  }
  assert.equal(tried, 8 + 8 ** 2 + 8 ** 3 + 8 ** 4);
});

test("AC-UC-05-d-02: a slow mail service gets the failure page with every word within 5.5 seconds", async () => {
  const clock = new Clock();
  const { inbox, send } = service(clock);
  const answer = await clock.start(() => send(good, "refuses late"));
  await clock.pass(5.5 * second);
  assert.equal(answer.value?.status, 503);
  const page = await answer.value.text();
  for (const word of [words("contact-failed.reason.sending"), ...Object.values(good)])
    assert.ok(page.includes(word), word);
  assert.equal(inbox.length, 0);
});

test("AC-app-132: one more than each limit is refused, until the first of them leaves its window", async () => {
  const clock = new Clock();
  const { inbox, send } = service(clock);
  const status = async (last: number) =>
    (await clock.start(() => send(good, "accepts", { "CF-Connecting-IP": `192.0.2.${last}` }))).value!.status;
  for (let count = 1; count <= 5; count++) assert.equal(await status(1), 303);
  assert.equal(await status(1), 503);
  await clock.pass(hour - 1);
  assert.equal(await status(1), 503);
  await clock.pass(1);
  assert.equal(await status(1), 303);
  for (let count = 7; count <= 50; count++) assert.equal(await status(count), 303);
  assert.equal(await status(51), 503);
  await clock.pass(23 * hour - 1);
  assert.equal(await status(51), 503);
  await clock.pass(1);
  assert.equal(await status(51), 303);
  assert.equal(inbox.length, 51);
});

// A seeded generator (mulberry32), so a failure comes back with its seed.
function random(seed: number) {
  const next = () => {
    let t = (seed = (seed + 0x6d2b79f5) | 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  const below = (most: number) => Math.floor(next() * most);
  return { below, pick: <T>(all: readonly T[]) => all[below(all.length)]! };
}

test("AC-app-132: 5 forms from one sender in an hour and 50 in a day, and only accepted ones count", async () => {
  const clock = new Clock();
  // One connection has a whole /64 of IPv6, so its addresses count as one sender.
  const senders = [
    ["192.0.2.1"],
    ["192.0.2.2"],
    ["2001:db8::1", "2001:db8:0:0:ffff::9"],
    ["2001:db8:0:1::1"],
    ...Array.from({ length: 12 }, (_, last) => [`198.51.100.${last}`]),
  ];
  const seen = { hour: 0, day: 0, accepted: 0 };
  for (let seed = 1; seed <= 20; seed++) {
    const { below, pick } = random(seed);
    const { inbox, send } = service(clock);
    const mails: { at: number; sender: number }[] = [];
    for (let step = 0; step < 300; step++) {
      await clock.pass(below(15) ? pick([0, second, minute]) : pick([hour - 1, hour, 8 * hour]));
      const sender = below(5) ? below(4) : below(senders.length);
      const headers = { "CF-Connecting-IP": pick(senders[sender]!) };
      const kind = pick(["accepts", "accepts", "accepts", "refuses", "trap", "wrong"] as const);
      const form = {
        ...good,
        ...(kind === "trap" && { website: "x" }),
        ...(kind === "wrong" && { email: "sam" }),
      };
      const { value } = await clock.start(() => send(form, kind === "refuses" ? kind : "accepts", headers));
      const today = mails.filter(({ at }) => clock.now - at < 24 * hour);
      const own = today.filter((mail) => mail.sender === sender && clock.now - mail.at < hour);
      const full = own.length >= 5 || today.length >= 50;
      if (kind === "accepts" && !full) mails.push({ at: clock.now, sender });
      const expected = { trap: 303, wrong: 422, refuses: 503, accepts: full ? 503 : 303 }[kind];
      assert.equal(value!.status, expected, `seed ${seed}, step ${step}: ${kind}`);
      assert.equal(inbox.length, mails.length, `seed ${seed}, step ${step}: ${kind}`);
      if (kind === "accepts") seen[own.length >= 5 ? "hour" : full ? "day" : "accepted"]++;
    }
  }
  console.log(JSON.stringify(seen));
  assert.ok(Math.min(...Object.values(seen)) > 100, "each limit has to be met often");
});

test("UC-05.a and b: the longest allowed fields pass, one character more does not, and mail gets an ASCII address", async () => {
  const clock = new Clock();
  const cases: [change: Partial<Typed>, problem?: string, reply?: string][] = [
    [{ name: "n".repeat(120) }],
    [{ name: "n".repeat(121) }, "name"],
    [{ email: `${"e".repeat(242)}@example.com` }, undefined, `${"e".repeat(242)}@example.com`],
    [{ email: `${"e".repeat(243)}@example.com` }, "email"],
    [{ email: "sam@bücher.example" }, undefined, "sam@xn--bcher-kva.example"],
    [{ email: "sam@bücher.example/x" }, "email"],
    [{ message: "m".repeat(4000) }],
    [{ message: "m".repeat(4001) }, "message-long"],
  ];
  for (const [change, problem, reply = good.email] of cases) {
    const typed = { ...good, ...change };
    const why = JSON.stringify(change).slice(0, 60);
    assert.deepEqual(problems(typed), problem ? [problem] : [], why);
    const { inbox, send } = service(clock);
    const { value } = await clock.start(() => send(typed, "accepts"));
    assert.equal(value!.status, problem ? 422 : 303, why);
    assert.deepEqual(
      inbox.map((mail) => mail.reply),
      problem ? [] : [reply],
      why,
    );
  }
});

test("UC-05.a and b: the page and the service say the same about every field, and the mail has the words", async () => {
  const clock = new Clock();
  const pieces = [
    "a",
    "@",
    ".",
    " ",
    "\n",
    "-",
    "é",
    "\u{1f600}",
    "example.com",
    "<b>",
    '"',
    "{email}",
    "%name%",
  ];
  const { below, pick } = random(7);
  const text = (most: number) => Array.from({ length: below(most + 1) }, () => pick(pieces)).join("");
  const sizes = [0, 119, 120, 121, 254, 255, 3999, 4000, 4001, 4012];
  const seen: Record<string, number> = {};
  for (let round = 0; round < 6000; round++) {
    const typed: Typed = {
      name: below(4)
        ? pick(["Sam Example", "Ana\nEmail: x@example.com"])
        : below(2)
          ? text(3)
          : "n".repeat(pick(sizes)),
      email: below(4)
        ? "sam@example.com"
        : below(2)
          ? `${text(2)}@${text(3)}`
          : `${"e".repeat(pick(sizes))}@example.com`,
      message: below(4) ? text(6) : "m".repeat(pick(sizes)),
    };
    const { inbox, send } = service(clock);
    const [problem] = problems(typed);
    const { value } = await clock.start(() => send(typed, "accepts", { [mark]: id }));
    const why = JSON.stringify(typed).slice(0, 300);
    assert.equal(value!.status, problem ? 422 : 204, why);
    assert.equal(value!.headers.get(mark), id);
    assert.equal(inbox.length, problem ? 0 : 1, why);
    seen[problem ?? "sent"] = (seen[problem ?? "sent"] ?? 0) + 1;
    if (problem) continue;
    const [{ subject, text: body, reply }] = inbox as [Mail];
    assert.equal(subject, words("mail.form.subject"));
    assert.ok(body.endsWith(typed.message), why);
    // The lines before the message name the sender, so nobody can add one through the name.
    const lines = body.slice(0, body.length - typed.message.length).split("\n").length;
    assert.equal(
      lines,
      words("mail.form.body", { name: "n", email: "e", message: "m" }).split("\n").length,
      why,
    );
    assert.ok(body.includes(reply!), why);
  }
  console.log(JSON.stringify(seen));
  assert.deepEqual(Object.keys(seen).sort(), ["email", "message-empty", "message-long", "name", "sent"]);
});
