#!/usr/bin/env node
/**
 * Prints the digest for a ticket file: `node sample-app/cli.js sample-app/tickets.txt`.
 */
import { readFileSync } from "node:fs";
import { parseTickets, byPriority, countOpen } from "./tickets.js";
import { digestLine, totalPriority } from "./report.js";
import { daysLeft } from "./dates.js";

const file = process.argv[2] ?? new URL("./tickets.txt", import.meta.url).pathname;
const tickets = byPriority(parseTickets(readFileSync(file, "utf8")));
for (const ticket of tickets) {
  const left = daysLeft(ticket.due);
  process.stdout.write(`${digestLine(ticket)} due in ${left} day(s)\n`);
}
process.stdout.write(`${countOpen(tickets)} open, priority total ${totalPriority(tickets)}\n`);
