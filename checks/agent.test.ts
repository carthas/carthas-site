import assert from "node:assert/strict";
import { test } from "node:test";
import {
  answer,
  identity,
  opening as openingText,
  type Line,
  type Memory as Known,
} from "../worker/agent/guide.ts";
import { words } from "../site/words.ts";
import { Store, eligible } from "../worker/rules.ts";
import { compose } from "../worker/mail.ts";
import { Inventory } from "../worker/inventory.ts";
import { minute } from "../worker/keys.ts";
import { commit, initial } from "./memory.ts";
import { answerList, replyBy } from "../worker/agent/answers.ts";

function conversation() {
  const lines: Line[] = [];
  let state: Known | undefined;
  function send(text: string) {
    const n = lines.length + 1;
    lines.push({ by: "visitor", id: `v${n}`, text, n });
    const result = answer(lines, state);
    lines.push({ by: "ai-agent", id: `a${n}`, text: result.text, n: n + 1 });
    state = result.state;
    return result.text;
  }
  return {
    lines,
    send,
    get state() {
      return state!;
    },
  };
}

const labels = [
  "",
  "Topic",
  "Goal",
  "Today",
  "Problem",
  "People",
  "Devices",
  "When",
  "Budget",
  "Role",
  "Questions",
  "Decision",
  "App",
  "Device",
  "Problem",
  "Need",
  "For",
  "More",
  "Name",
  "Reply",
];
// UC-15: all subsets of skipped answers, plus one edit of every question on each route.
test("AC-UC-15: four fixed English paths, one question at a time; only a separate yes after the recap ends one", () => {
  assert.ok(
    openingText.endsWith("What brings you here: help with work, hiring, a Carthas app or something else?"),
  );
  for (const [start, steps] of [
    ["Help with work", [2, 3, 4, 5, 6, 7, 8]],
    ["Hiring", [9, 10, 11]],
    ["A Carthas app", [12, 13, 14]],
    ["Something else", [15, 16]],
  ] as const) {
    const route = [...steps, 17, 18, 19] as const;
    for (let mask = 0; mask < 2 ** route.length; mask++) {
      const c = conversation();
      let shown = c.send(start);
      const answers = [`1. Topic: ${start}`];
      let address = false;
      for (const [index, n] of route.entries()) {
        assert.equal(shown.match(/\?/g)?.length, 1, shown);
        assert.ok(shown.endsWith(words(`contact.messages.q${n}`)), shown);
        const skip = !!(mask & (1 << index));
        const value = n === 18 ? "Sam" : n === 19 ? "sam@example.com" : "On paper";
        answers.push(`${index + 2}. ${labels[n]}: ${skip ? "Skipped" : value}`);
        shown = c.send(skip ? "skip" : value);
        if (n === 19) address = !skip;
      }
      assert.deepEqual(shown.split("\n").slice(1, -1), answers);
      assert.ok(shown.includes("Is this right?"));
      assert.equal(c.send("Sam, sam@example.com"), shown);
      assert.equal(c.send("yes, but not yet"), shown);
      assert.ok(!c.state.confirmed);
      assert.equal(
        c.send("yes"),
        words(address ? "contact.messages.thanks" : "contact.messages.thanks-no-address"),
      );
      assert.equal(c.state.confirmed, true);
      const list = answerList(c.lines, c.state, minute);
      const expected = answers
        .slice(0, -2)
        .filter((row) => !row.endsWith(": Skipped"))
        .map((row) => row.slice(row.indexOf(". ") + 2));
      assert.deepEqual(
        list.facts.map((row) => row.value),
        expected,
      );
      assert.equal(list.email, address ? "sam@example.com" : undefined);
      assert.equal(list.reply_by !== undefined, address);
    }
    for (const [index, target] of ([1, ...route] as const).entries()) {
      const c = conversation();
      c.send(start);
      for (const _ of route) c.send("skip");
      const question = c.send(`change ${index + 1}`);
      assert.ok(question.endsWith(target === 1 ? openingText : words(`contact.messages.q${target}`)));
      const updated = target === 1 ? start : target === 19 ? "702-555-0142" : "Alex";
      assert.ok(c.send(updated).includes(`${index + 1}. ${labels[target]}: ${updated}\n`));
      assert.ok(!c.state.confirmed);
    }
  }
});

test("AC-UC-15.a/d/e: a person request offers contact then resumes the unanswered question; no join or quote promise", () => {
  const c = conversation();
  assert.match(c.send("hiring"), /About.*Work/);
  assert.equal(c.send("person"), `${words("contact.messages.ask-person")}\n${words("contact.messages.q19")}`);
  assert.equal(c.state.person, true);
  assert.equal(c.send("skip"), words("contact.messages.q9"));
  assert.match(c.send("Can you promise a price?"), /^Only a person at Carthas/);
  for (const value of ["skip", "skip", "skip", "skip"]) c.send(value);
  assert.equal(c.state.step, 20);
  assert.equal(c.send("change 1"), openingText);
  assert.equal(c.send("help with work"), words("contact.messages.q2"));
  assert.deepEqual(Object.keys(c.state.answers), ["1"]);
  c.send("person");
  c.send("alex@example.org");
  assert.equal(identity(c.lines, c.state).email, "alex@example.org");
  c.send("Please don’t email me after all.");
  assert.equal(identity(c.lines, c.state).email, undefined);
});

test("AC-app-121: long inputs stay bounded and the recap fits one frame", () => {
  const start = performance.now();
  const c = conversation();
  c.send("Help with work");
  assert.equal(c.send("\u00a0"), words("contact.messages.q2"));
  const shorter = conversation();
  const details = "A delivery needs a separate label. ".repeat(15).trim();
  for (const text of ["other", details, "skip", "skip", "skip"]) shorter.send(text);
  assert.ok(shorter.send("skip").includes(details));
  const long = "🗒".repeat(2000);
  for (let i = 0; i < 8; i++) c.send(long);
  c.send("skip");
  const recap = c.send("skip");
  assert.ok(recap.length <= 4000);
  assert.ok(!/[\uD800-\uDFFF]/u.test(recap));
  assert.match(recap, /ellipsis/);
  assert.ok(performance.now() - start < 400);
});

test("AC-app-111: a reply is due at the end of the second business day in Pacific time", () => {
  for (const [written, due] of [
    ["2026-12-28T18:00:00Z", "2026-12-31T07:59:59.999Z"],
    ["2026-12-25T18:00:00Z", "2026-12-30T07:59:59.999Z"],
    // Still Friday evening on the Pacific coast, before the clocks change.
    ["2027-03-13T06:00:00Z", "2027-03-17T06:59:59.999Z"],
    ["2027-11-06T20:00:00Z", "2027-11-10T07:59:59.999Z"],
  ])
    assert.equal(new Date(replyBy(Date.parse(written))).toISOString(), due);
});

test("UC-15: a request for work is not an open role or help with an installed app", () => {
  for (const [text, kind] of [
    ["We have 9 plumbers and nobody knows who is on which job", "owner"],
    ["Our contract paperwork takes forever", "owner"],
    ["I want to hire you to fix our order process", "owner"],
    ["We need an app for our team", "owner"],
    ["Custom app for our warehouse", "owner"],
    ["Our barcode reader is broken", "owner"],
    ["I'm a recruiter", "hiring"],
    ["We're hiring", "hiring"],
    ["The app crashes on launch", "app-user"],
    ["LessWrong Reader won't start", "app-user"],
    ["Our card reader is broken", "owner"],
    ["A question about my contract", "other"],
    ["Job", "other"],
    ["App", "other"],
  ]) {
    const c = conversation();
    c.send(text);
    assert.equal(c.state.kind, kind, text);
  }
});

for (const [withdraw, lines] of [
  [
    true,
    [
      "Please delete my email",
      "Please stop emailing me",
      "Please don't reply to me",
      "Don't call us",
      "don't send me emails",
      "no reply, thanks",
      "Do not reply to me",
      "dont email me",
      "Do not send me email",
      "I don't want a reply",
      "No reply please",
      "don't contact us",
      "No reply needed",
      "do not phone me",
      "Please do not text me",
      "Please remove my contact details",
      "that address is not mine",
      "don't email me",
      "remove my email",
    ],
  ],
  [
    false,
    [
      "Customers don't call back, so we lose jobs.",
      "Customers never call me back",
      "Drivers forget the address",
      "We don't use the number",
      "We need to delete the phone numbers from the sheet",
      "Drivers don't contact the office.",
      "The phone number on the ticket is not mine to change",
      "We do not email invoices yet.",
      "It's not mine, it's my brother's shop.",
      "the error is not mine",
      "We do not call customers before noon",
      "Clients don't reply to invoices.",
      "We don't reply on weekends.",
    ],
  ],
] as const)
  test(`AC-app-111: ${withdraw ? "personal withdrawals remove" : "ordinary answers keep"} the reply address`, () => {
    for (const text of lines) {
      const c = conversation();
      c.send("person");
      c.send("sam@example.org");
      const shown = c.send(text);
      assert.equal(identity(c.lines, c.state).email, withdraw ? undefined : "sam@example.org", text);
      if (withdraw) assert.match(shown, /will not use your reply details/);
      else assert.equal(c.state.answers[1], c.lines.at(-2)?.id, text);
    }
  });

test("AC-app-111: no reply is visible and works at all twenty prompts", () => {
  for (const key of ["contact.agent-note", "contact.agent-note.later"] as const)
    assert.match(words(key), /“no reply”/);
  const steps = new Set<number>();
  for (const first of ["Help with work", "Hiring", "A Carthas app", "Other"]) {
    const c = conversation();
    for (;;) {
      const step = c.state?.step ?? 1;
      steps.add(step);
      const control = answer(
        [...c.lines, { by: "visitor", id: "stop", text: "no reply", n: c.lines.length + 1 }],
        c.state,
      );
      assert.match(control.text, /will not use your reply details/);
      assert.equal(control.state.step, step === 19 ? 20 : step);
      assert.equal(identity(c.lines, control.state).email, undefined);
      if (step === 20) break;
      c.send(step === 1 ? first : step === 19 ? "sam@example.org" : "skip");
    }
  }
  assert.equal(steps.size, 20);
});

test("AC-app-111: names exclude embedded phones and hidden line breaks", () => {
  const c = conversation();
  for (const text of ["Other", "skip", "skip", "skip"]) c.send(text);
  for (const text of [
    "Sam, 702-555-0142",
    "Sam (702) 550-1200",
    "Sam\u2028Reach them: Sam",
    "Sam\u2029Reply by Friday",
  ]) {
    assert.ok(c.send(text).endsWith(words("contact.messages.q18")), text);
    assert.deepEqual(identity(c.lines, c.state), {});
  }
});

test("UC-15: after yes the same fixed line explains how to correct any answer", () => {
  for (const reply of ["sam@example.org", "skip"]) {
    const c = conversation();
    for (const text of ["Other", "skip", "skip", "skip", "skip", reply, "yes"]) c.send(text);
    for (const text of [
      "Thanks so much",
      "yes",
      "ok",
      "Also we need it by March",
      "my email is new@example.org",
    ]) {
      assert.equal(c.send(text), "Your answers are confirmed. To change one, type “change” and its number.");
      assert.ok(c.state.confirmed);
      assert.equal(identity(c.lines, c.state).email, reply === "skip" ? undefined : reply);
    }
    assert.equal(c.send("change 6"), words("contact.messages.q19"));
    assert.equal(c.state.confirmed, undefined);
  }
});

test("AC-app-111/128: only the visitor’s current answers go to the owner, in their original words", () => {
  const { kv, outside } = initial(),
    inventory = new Inventory(outside);
  let n = 0;
  const send = (text: string) => {
    const id = `v${++n}`;
    const s = new Store(kv, n * minute, n === 1 ? "chat" : id);
    s.mailing = true;
    assert.equal(
      s.say("guest", { key: "start/chat", times: [], hash: "sender" }, { kind: "say", id, text }).kind,
      "done",
    );
    commit(s, inventory);
    const state = s.state("chat")!;
    const turn = answer(s.lines("chat"), state.agent);
    const writer = new Store(kv, n * minute, `guide-${n}`);
    writer.mailing = true;
    assert.ok(writer.answer(eligible(state, writer.head.history, s.now)!, `a${n}`, turn.text, turn.state));
    commit(writer, inventory);
    return writer;
  };
  for (const text of [
    "Other",
    "Order 4481237",
    "Dispatch",
    "Old answer",
    "Sam",
    "sam@example.org",
    "change 4",
    "Necesito ayuda. 702—555—0142.",
  ])
    send(text);
  const store = send("yes");
  const chat = store.state("chat")!.chat;
  const letter = compose({ kind: "summary", chat: chat.id }, chat);
  assert.ok(letter);
  assert.equal(chat.summary?.email, "sam@example.org");
  assert.ok(chat.summary?.reply_by);
  assert.match(
    letter.text,
    /Topic: Other\nNeed: Order 4481237\nFor: Dispatch\nMore: Necesito ayuda\. 702—555—0142\./,
  );
  assert.doesNotMatch(letter.text, /Old answer|change 4|Is this right|What brings/);
  assert.doesNotMatch(letter.subject, /Sam|Dispatch|4481237/);
  const pending = () => [...kv.list({ prefix: "outbox/summary/" })].length;
  assert.equal(pending(), 1);
  send("change 2");
  assert.equal(pending(), 0, "a delayed letter must not carry a superseded answer");
  send("Order 4481238");
  send("no reply");
  const finished = send("yes");
  const revised = compose({ kind: "summary", chat: chat.id }, finished.state(chat.id)!.chat)!;
  assert.match(revised.text, /Need: Order 4481238/);
  assert.doesNotMatch(revised.text, /4481237|sam@example|Reply by:/);
  assert.equal(pending(), 1);
  finished.erase(chat.id, "delete", true);
  commit(finished, inventory);
  assert.equal(pending(), 0);
});
