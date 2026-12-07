// Estimated print dates with one or two printers.
//   node --test "test/*.test.mjs"

import test from "node:test";
import assert from "node:assert/strict";
import { scheduleQueue } from "../src/printSchedule.js";

const now = new Date("2026-12-07T00:00:00Z");
const hoursOut = (e) => (e.estDate - now) / 36e5;
const queue = [
  { id: "A", jobs: [10] },
  { id: "B", jobs: [2, 2] },
  { id: "C", jobs: [6] },
];
const run = (printers, hrsPerDay = 24, q = queue) => scheduleQueue(q, { printers, hrsPerDay, now });

test("one printer: a plain running total, as before", () => {
  const e = run(1);
  assert.deepEqual([e.A, e.B, e.C].map(hoursOut), [10, 14, 20]);
});

test("two printers: the short order slips past the long print on the free machine", () => {
  const e = run(2);
  assert.deepEqual([e.A, e.B, e.C].map(hoursOut), [10, 4, 10]);
});

test("one long print is not halved by a second printer", () => {
  assert.equal(hoursOut(run(2, 24, [{ id: "A", jobs: [10] }]).A), 10);
});

test("two of the same print can run side by side", () => {
  assert.equal(hoursOut(run(2, 24, [{ id: "A", jobs: [10, 10] }]).A), 10);
});

test("fewer hours a day pushes the date out", () => {
  assert.equal(hoursOut(run(1, 12).C), 40);
  assert.equal(hoursOut(run(2, 12).C), 20);
});

test("printing hours shown stay the same whatever the printer count", () => {
  for (const printers of [1, 2]) {
    const e = run(printers);
    assert.deepEqual([e.A, e.B, e.C].map((x) => [x.hrsAhead, x.hrsThis]), [[0, 10], [10, 4], [14, 6]]);
  }
});

test("an order with no print time does not move the queue", () => {
  const e = run(1, 24, [{ id: "A", jobs: [] }, { id: "B", jobs: [3] }]);
  assert.equal(e.A.hrsThis, 0);
  assert.equal(hoursOut(e.B), 3);
});
