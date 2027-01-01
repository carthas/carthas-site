import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { words, type WordKey } from "../site/words.ts";

type Example = {
  key: WordKey;
  values: Record<string, string | number>;
  expected: string;
  maximum: number | null;
  template: string;
};
const examples: Example[] = JSON.parse(readFileSync(0, "utf8"));

test("AC-app-01: every example and shared label, including repeated and missing fields", () => {
  for (const { key, values, expected, maximum, template } of examples) {
    assert.equal(words(key, values), expected, key);
    assert.throws(() => words(key, { ...values, unexpected: expected }), /Unexpected/, key);
    for (const field of Object.keys(values)) {
      const missing = { ...values };
      delete missing[field];
      assert.throws(() => words(key, missing), /Missing|Invalid count/, key);
      if (field === "count") continue;
      for (const invalid of ["", " ", 1]) {
        assert.throws(() => words(key, { ...values, [field]: invalid }), /Invalid/, key);
      }
      if (maximum !== null) {
        const uses = template.split(`{${field}}`).length - 1;
        const room = Math.floor((maximum - Array.from(expected).length) / uses);
        const padding = Array.from((values[field] + " ").repeat(room))
          .slice(0, room)
          .join("");
        const full = { ...values, [field]: values[field] + padding };
        assert.doesNotThrow(() => words(key, full), key);
        assert.throws(() => words(key, { ...full, [field]: full[field] + "." }), /Too long/, key);
      }
    }
  }
  // @ts-expect-error A project field without a deck entry cannot serve as a fixed label.
  assert.throws(() => words("case-study.ownership"), /Unknown/);
});

test("Privacy launch checks: distinguish both companies’ message retention from billing records", () => {
  const notice = words("privacy.statement.agent");
  assert.match(notice, /current answers to OpenCode/);
  assert.match(notice, /leave out the name and reply questions/);
  assert.match(notice, /include your recent messages to them/);
  assert.match(notice, /anywhere in the world/);
  assert.match(notice, /OpenCode says it does not store your messages/);
  assert.match(notice, /the company keeps no messages and does not use them to train the model\./);
  assert.match(notice, /OpenCode may keep records of use and billing\./);
});

test("AC-app-01: zero and many take the other form, only one takes the singular", () => {
  for (const { key, values, expected } of examples) {
    if (typeof values.count !== "number" || values.count === 1) continue;
    const singular = examples.find((row) => row.key === key && row.values.count === 1)!;
    for (let count = 0; count <= 12_000; count++) {
      const digits = String(count).replace(/\B(?=(\d{3})+$)/g, ",");
      const phrase = count === 1 ? singular.expected : expected.replace(/[0-9,]+/, digits);
      assert.equal(words(key, { count }), phrase, `${key}: ${count}`);
    }
    for (const count of [-1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, "1"]) {
      assert.throws(() => words(key, { count }), /Invalid count/);
    }
  }
});

test("AC-app-01: one substitution pass keeps plain text for mail and pages", () => {
  const example = examples.find((row) => row.key === "mail.form.body")!;
  const message = `${example.values.message} {name} $&`;
  const body = words(example.key, { ...example.values, message });
  assert.equal(body, `${example.expected} {name} $&`);
  const { who } = examples.find((row) => row.key === "contact.spoken.answer")!.values;
  const answer = words("contact.spoken.answer", { who, text: body });
  assert.equal(answer, `${who}: ${body}`);
});
