import assert from "node:assert/strict";
import test from "node:test";
import { averageQuantity, findLine, parseLine, parseLines, parseQuantity } from "../orders.js";
import { restockQueue, summaryOf, unitsOnHand } from "../stock.js";
import { discountFor, isAtBoundary, linePrice, rateOrNull } from "../format.js";
import { hasText } from "../extra.js";

const LINES = ["PO-1|3|bolt,nut", "PO-2|1|washer"];

test("an order line becomes an order line", () => {
  const line = parseLine("PO-1|3|bolt,nut");
  assert.equal(line.reference, "PO-1");
  assert.equal(line.quantity, 3);
  assert.deepEqual(line.items, ["bolt", "nut"]);
});

test("blank rows are skipped", () => {
  assert.equal(parseLines(`${LINES[0]}\n\n${LINES[1]}\n`).length, 2);
});

test("a quantity is read as a number", () => {
  assert.equal(parseQuantity("7"), 7);
  assert.equal(parseQuantity("not a quantity"), 1);
});

test("the first line of an order can be found by reference", () => {
  assert.equal(findLine(parseLines(LINES.join("\n")), "PO-1").reference, "PO-1");
});

test("a reference the order does not have is not found", () => {
  assert.equal(findLine(parseLines(LINES.join("\n")), "PO-9"), undefined);
});

test("an average quantity is a number", () => {
  assert.ok(Number.isFinite(averageQuantity(parseLines(LINES.join("\n")))));
});

test("an order with no quantity averages to zero", () => {
  assert.equal(averageQuantity([]), 0);
  assert.equal(averageQuantity([{ quantity: 0 }]), 0);
});

test("the units on the shelf are returned", () => {
  assert.equal(unitsOnHand({ units: 4 }), 4);
});

test("a shelf with one unit left is picked now", () => {
  assert.equal(restockQueue({ units: 1 }), "now");
});

test("a full shelf waits for the normal run", () => {
  assert.equal(restockQueue({ units: 5 }), "run");
});

test("a shelf label names the shelf and its units", () => {
  assert.equal(summaryOf({ code: "A-1", units: 3 }), "A-1: 3");
});

test("an order line is priced in rupees with two decimals", () => {
  assert.equal(linePrice({ price: 12.5 }), "INR12.50");
});

test("a gold customer gets fifteen percent off", () => {
  assert.equal(discountFor("gold"), 15);
});

test("every other tier pays the full price", () => {
  assert.equal(discountFor("silver"), 0);
});

test("a step is read as a rate", () => {
  assert.equal(rateOrNull("4"), 4);
  assert.equal(rateOrNull("0"), 0);
});

test("step one is on the boundary, the steps after it are not", () => {
  assert.equal(isAtBoundary(1), true);
  assert.equal(isAtBoundary(2), false);
  assert.equal(isAtBoundary(3), false);
});

test("a form field has text only when it contains non-whitespace text", () => {
  assert.equal(hasText("ready"), true);
  assert.equal(hasText("  ready  "), true);
  assert.equal(hasText("   "), false);
  assert.equal(hasText(""), false);
  assert.equal(hasText(42), false);
});
