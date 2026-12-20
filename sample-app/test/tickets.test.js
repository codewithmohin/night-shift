import assert from "node:assert/strict";
import test from "node:test";
import {
  averagePriority,
  byPriority,
  countOpen,
  describe,
  findTicket,
  normaliseTitles,
  ownerOf,
  parsePriority,
  parseTicket,
  parseTickets,
  priorityLabel
} from "../tickets.js";

const LINES = [
  "T-1|Card reader offline|1|2026-12-21|asha|hardware",
  "T-2|Refund missing|2|2026-12-23|rahul|billing"
];

test("a ticket line becomes a ticket", () => {
  const ticket = parseTicket(LINES[0]);
  assert.equal(ticket.id, "T-1");
  assert.equal(ticket.priority, 1);
  assert.deepEqual(ticket.tags, ["hardware"]);
});

test("blank lines are skipped", () => {
  assert.equal(parseTickets(`${LINES[0]}\n\n${LINES[1]}\n`).length, 2);
});

test("sorting keeps every ticket", () => {
  const sorted = byPriority(parseTickets(LINES.join("\n")));
  assert.equal(sorted.length, 2);
  assert.deepEqual(sorted.map((ticket) => ticket.id).sort(), ["T-1", "T-2"]);
});

test("the first ticket can be found by id", () => {
  const tickets = parseTickets(LINES.join("\n"));
  assert.equal(findTicket(tickets, "T-1").id, "T-1");
});

test("open tickets are counted", () => {
  assert.equal(countOpen(parseTickets(LINES.join("\n"))), 2);
  assert.equal(countOpen([]), 0);
});

test("an average priority is a number", () => {
  assert.ok(Number.isFinite(averagePriority(parseTickets(LINES.join("\n")))));
});

test("priority 1 is urgent", () => {
  assert.equal(priorityLabel({ priority: 1 }), "urgent");
});

test("an unknown priority falls back to normal", () => {
  assert.equal(parsePriority("not a number"), 3);
});

test("the owner is returned", () => {
  assert.equal(ownerOf({ owner: "asha" }), "asha");
});

test("a ticket is described by its id and title", () => {
  assert.equal(describe({ id: "T-1", title: "Card reader offline", priority: 1 }), "T-1 Card reader offline");
});

test("titles are trimmed in place", () => {
  const tickets = normaliseTitles([{ title: "  spaced  " }]);
  assert.equal(tickets[0].title, "spaced");
});
