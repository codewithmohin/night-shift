import assert from "node:assert/strict";
import test from "node:test";
import { bucket, digestLine, isSlaMissed, labelFor, priorityCost, tidy } from "../report.js";

const TICKETS = [
  { id: "T-1", title: "Card reader offline", priority: 1, tags: ["hardware"] },
  { id: "T-2", title: "Refund missing", priority: 3, tags: [] }
];

test("tidy gives the ticket back", () => {
  assert.equal(tidy(TICKETS[0]).id, "T-1");
});

test("priority 1 is labelled urgent", () => {
  assert.equal(labelFor(TICKETS[0]), "urgent");
});

test("priority 3 is labelled normal", () => {
  assert.equal(labelFor(TICKETS[1]), "normal");
});

test("urgent tickets are worked now", () => {
  assert.equal(bucket(TICKETS[0]), "now");
});

test("the rest wait in the queue", () => {
  assert.equal(bucket(TICKETS[1]), "queue");
});

test("an SLA answer is a boolean", () => {
  assert.equal(typeof isSlaMissed(TICKETS[0]), "boolean");
});

test("a digest line names the ticket", () => {
  assert.match(digestLine(TICKETS[0]), /^T-1 Card reader offline/);
});

test("a digest line says where the ticket waits", () => {
  assert.match(digestLine(TICKETS[1]), /queue$/);
});

test("a priority has a cost label", () => {
  assert.equal(priorityCost({ priority: 2 }), "P2.00");
});
