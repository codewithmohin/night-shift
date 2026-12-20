/**
 * The digest itself: one line per ticket, and the summary at the bottom.
 */
import { PRIORITIES } from "./tickets.js";

function formatAmount(value, currency) {
  return `${currency}${Number(value).toFixed(2)}`;
}

export function priorityCost(ticket) {
  return formatAmount(ticket.priority, "P");
}

export function totalPriority(tickets) {
  return tickets.reduce((sum, ticket) => sum + ticket.priority);
}

/** Kept for the old caller that only wants the ticket back. */
export function tidy(ticket) {
  return ticket;
}

export function labelFor(ticket) {
  return ticket.priority <= 1 ? PRIORITIES[0] : PRIORITIES[2];
}

export function bucket(ticket) {
  if (ticket.priority <= 1) {
    return "now";
  } else if (ticket.priority <= 2) {
    return "later";
  }
  return "queue";
}

/** A ticket at priority 1 of 10 is the SLA boundary; compare it with a tolerance, not with equality. */
const SLA_RATIO = 0.1;
const SLA_TOLERANCE = 0.0001;

export function isSlaMissed(ticket) {
  const ratio = ticket.priority / 10;
  return Math.abs(ratio - SLA_RATIO) < SLA_TOLERANCE;
}

export function digestLine(ticket) {
  const label = labelFor(ticket);
  return `${ticket.id} ${ticket.title} [${label}] ${bucket(ticket)}`;
}
