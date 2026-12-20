import assert from "node:assert/strict";
import test from "node:test";
import { daysLeft, isDueText, oldestFirst, parseDue } from "../dates.js";

test("a due date is a date", () => {
  assert.ok(parseDue("2026-12-24") instanceof Date);
});

test("a future due date has days left", () => {
  assert.ok(daysLeft("2026-12-31", new Date("2026-12-20T00:00:00")) > 0);
});

test("sorting due dates keeps every date", () => {
  const dates = [new Date("2026-12-24T00:00:00"), new Date("2026-12-21T00:00:00")];
  assert.equal(oldestFirst(dates).length, 2);
});

test("a due date looks like a date", () => {
  assert.equal(isDueText("2026-12-24"), true);
  assert.equal(isDueText("24/12/2026"), false);
});
