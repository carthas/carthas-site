import assert from "node:assert/strict";
import test from "node:test";
import reader from "../design/content/work/lesswrong-reader/index.json" with { type: "json" };
import inspection from "../design/content/work/home-inspection-app/index.json" with { type: "json" };
import companion from "../design/content/work/carthas-app/index.json" with { type: "json" };
import { published, type Preview, type Study } from "../site/projects.ts";

const records = [reader, inspection, companion];

test("AC-work-full-01, AC-work-missing-data-01, AC-case-study-full-29: Work order and Next", () => {
  assert.throws(() => published([]), /at least one project/);
  for (let size = 1; size <= records.length; size++) {
    for (let mask = 0; mask < 2 ** size; mask++) {
      const ordered = records.slice(0, size).map(({ slug, order }, i) => ({
        ...(mask & (1 << i) ? reader : inspection), slug, order,
      }));
      for (const input of permutations(ordered)) {
        const pages = published(input);
        assert.deepEqual(pages.map(page => page.slug), ordered.map(record => record.slug));
        for (const [i, page] of pages.entries()) {
          const working = Boolean(mask & (1 << i));
          assert.equal(page.screen, working ? "case-study" : "project-preview");
          const others = [...ordered.slice(i + 1), ...ordered.slice(0, i)];
          const next = working ? others.find(item => item.status === "working") : undefined;
          assert.equal(page.next?.slug, next?.slug);
        }
      }
    }
  }
});

function* permutations(items: (Study | Preview)[]): Generator<(Study | Preview)[]> {
  if (!items.length) yield [];
  for (const first of items) {
    for (const rest of permutations(items.filter(item => item !== first))) yield [first, ...rest];
  }
}

test("AC-app-14: planning previews cannot acquire case study claims", () => {
  for (const field of ["numbers", "result", "stack", "decisions"] as const) {
    assert.throws(() => published([{ ...inspection, [field]: reader[field] }]), /planning preview/);
  }
});

test("AC-app-18: measurements need a day, note, value, label and method, or no group at all", () => {
  const { numbers, measured_on, measured_note, ...without } = reader;
  assert.equal(published([without])[0].project, without);
  for (const change of [{ measured_on: "" }, { measured_note: "" }, { numbers: [] }]) {
    assert.throws(() => published([{ ...reader, ...change }]), /measurements/);
  }
  for (const field of ["value", "label", "how"]) {
    const broken = numbers.map((number, i) => i ? { ...number, [field]: "" } : number);
    assert.throws(() => published([{ ...reader, numbers: broken }]), /measurements/);
  }
});
