import assert from "node:assert/strict";
import test from "node:test";
import { longDate } from "../site/dates.ts";

const months = [
  ["January", 31], ["February", 28], ["March", 31], ["April", 30], ["May", 31], ["June", 30],
  ["July", 31], ["August", 31], ["September", 30], ["October", 31], ["November", 30], ["December", 31],
] as const;

test("scope.md: every day of 2026 to 2028 in words, and no day that the calendar lacks", () => {
  assert.equal(longDate("2026-12-26"), "December 26, 2026");
  for (const year of [2026, 2027, 2028]) {
    months.forEach(([name, length], index) => {
      const days = name === "February" && year === 2028 ? 29 : length;
      for (let day = 0; day <= 32; day++) {
        const text = [year, index + 1, day].map(part => String(part).padStart(2, "0")).join("-");
        if (day >= 1 && day <= days) assert.equal(longDate(text), `${name} ${day}, ${year}`);
        else assert.throws(() => longDate(text), text);
      }
    });
  }
  for (const text of ["", "2026", "2026-12", "2026-13-01", "26-12-29", "2026-12-29T00:00:00Z", "December 29, 2026"]) {
    assert.throws(() => longDate(text), text);
  }
});
