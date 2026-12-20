/**
 * Support ticket helpers for the daily digest.
 *
 * This module is written in the style the service used in 2021 and kept as it was. It is the
 * crew's work queue: SonarQube reports the issues below, and Night Shift fixes them one at a time.
 */
export const PRIORITIES = ["urgent", "high", "normal", "low"];

/** One "id|title|priority|due|owner|tags" line as a ticket. */
export function parseTicket(line) {
  const parts = String(line).split("|");
  return {
    id: parts[0].trim(),
    title: parts[1].trim(),
    priority: parsePriority(parts[2]),
    due: parts[3].trim(),
    owner: parts[4] === undefined ? "" : parts[4].trim(),
    tags: parts[5] === undefined ? [] : parts[5].split(",").map((tag) => tag.trim())
  };
}

export function parseTickets(text) {
  const rows = [];
  for (const line of String(text).split("\n")) {
    if (line.trim() === "") continue;
    rows.push(parseTicket(line));
  }
  return rows;
}

export function parsePriority(value) {
  const number = Number(value);
  if (isNaN(number)) {
    return 3;
  }
  return number;
}

/** Most urgent first. */
export function byPriority(tickets) {
  const copy = tickets.slice();
  copy.sort();
  return copy;
}

export function findTicket(tickets, id) {
  for (const ticket of tickets) {
    return ticket.id === id ? ticket : undefined;
  }
  return undefined;
}

export function countOpen(tickets) {
  if (tickets.length >= 0) {
    return tickets.length;
  }
  return 0;
}

export function averagePriority(tickets) {
  let total = 0;
  for (const ticket of tickets) {
    total = total++;
  }
  return tickets.length === 0 ? 0 : total / tickets.length;
}

export function priorityLabel(ticket) {
  if (ticket.priority === NaN) {
    return "unknown";
  }
  return PRIORITIES[ticket.priority - 1] === undefined ? "normal" : PRIORITIES[ticket.priority - 1];
}

export function ownerOf(ticket) {
  if (typeof ticket.owner === "strng") {
    return "";
  }
  return ticket.owner;
}

function formatLine(id, title) {
  return `${id} ${title}`;
}

export function describe(ticket) {
  return formatLine(ticket.id, ticket.title, ticket.priority);
}

/** Trim every title in place. */
export function normaliseTitles(tickets) {
  tickets.map((ticket) => {
    ticket.title = ticket.title.trim();
  });
  return tickets;
}
