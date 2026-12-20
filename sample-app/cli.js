#!/usr/bin/env node
/**
 * Prints the digest for a ticket file: `node sample-app/cli.js sample-app/tickets.txt`.
 * The file must be one that ships inside sample-app; anything else is refused.
 */
import { readFileSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseTickets, byPriority, countOpen } from "./tickets.js";
import { digestLine, totalPriority } from "./report.js";
import { daysLeft } from "./dates.js";

const appDir = fileURLToPath(new URL(".", import.meta.url));

/**
 * The ticket file named on the command line. Only the file name is used, and it has to match a
 * file that really sits in sample-app, so the argument can never point at a path outside it.
 */
function ticketFile() {
  const given = process.argv[2];
  if (given === undefined) return fileURLToPath(new URL("./tickets.txt", import.meta.url));
  const name = basename(given);
  const known = readdirSync(appDir).filter((entry) => entry === name);
  if (known.length === 0) {
    process.stderr.write(`no ticket file called ${name} in sample-app\n`);
    process.exit(1);
  }
  return join(appDir, known[0]);
}

const tickets = byPriority(parseTickets(readFileSync(ticketFile(), "utf8")));
for (const ticket of tickets) {
  const left = daysLeft(ticket.due);
  process.stdout.write(`${digestLine(ticket)} due in ${left} day(s)\n`);
}
process.stdout.write(`${countOpen(tickets)} open, priority total ${totalPriority(tickets)}\n`);
