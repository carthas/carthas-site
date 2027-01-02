import assert from "node:assert/strict";
import test from "node:test";
import sample from "../design/mockups/fixtures/app.json" with { type: "json" };
import { published, type App } from "../site/apps.ts";

// The sample app of the drawings, as a record. Its stores review its pages before they list it.
const record: App = {
  ...sample, slug: "sample", listed: false, privacy_date: "2026-12-29",
  questions: sample.questions.map(([question, answer]) => ({ question, answer })),
};
const apple = { app_store_url: "https://apps.apple.com/us/app/example/id1" };
const google = { google_play_url: "https://play.google.com/store/apps/details?id=example" };
const states = [
  { listed: false }, { listed: false, ...apple },
  { listed: true, ...apple }, { listed: true, ...google }, { listed: true, ...apple, ...google },
];
const slugs = ["first", "second", "third"];

test("AC-app-10, AC-UC-14-d-01: Apps exists only with a listed app, and every app has both its pages", () => {
  let cases = 0;
  const walk = (apps: App[]) => {
    cases++;
    const wanted = apps.flatMap(({ slug }) => [`/apps/${slug}/privacy/`, `/apps/${slug}/support/`]);
    const inStore = apps.filter(app => app.listed).map(app => app.slug);
    const found = published(apps);
    assert.deepEqual(found.pages, inStore.length ? ["/apps/", ...wanted] : wanted);
    assert.deepEqual(found.listed.map(app => app.slug), inStore);
    if (apps.length < slugs.length) {
      for (const state of states) walk([...apps, { ...record, ...state, slug: slugs[apps.length] }]);
    }
  };
  walk([]);
  assert.equal(cases, 1 + 5 + 25 + 125);
});

test("states.csv, app-privacy.missing-data and app-support.missing-data: a missing fact stops the build", () => {
  const fields = ["name", "purpose", "collects", "goes_to", "delete", "devices", "privacy_date", "questions", "slug", "listed"] as const;
  const [first, ...others] = record.questions;
  const broken: [string, object][] = [
    ...fields.flatMap(field => [undefined, "", " "].map(value => [field, { [field]: value }] as [string, object])),
    ["questions", { questions: [] }],
    ...["question", "answer"].flatMap(part => ["", " ", undefined].flatMap(value => [
      ["question", { questions: [{ ...first, [part]: value }, ...others] }],
      ["question", { questions: [...others, { ...first, [part]: value }] }],
    ] as [string, object][])),
    ["day", { privacy_date: "2026-02-30" }],
  ];
  for (const state of states) {
    for (const [what, change] of broken) {
      const apps = [{ ...record, ...state, slug: "whole" }, { ...record, ...state, ...change } as App];
      for (const order of [apps, [apps[1], apps[0]]]) assert.throws(() => published(order), Error, what);
    }
  }
});

test("AC-app-10: a listing needs a store, and each address leads to its own store", () => {
  assert.throws(() => published([{ ...record, listed: true }]), /without a store/);
  for (const url of [google.google_play_url, "http://apps.apple.com/app/id1", "https://apps.apple.com.example/id1", "", "/apps/"]) {
    assert.throws(() => published([{ ...record, listed: true, ...google, app_store_url: url }]), url);
  }
  assert.throws(() => published([record, record]), /slug/);
});
