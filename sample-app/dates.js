/**
 * Due-date helpers for the digest. Same 2021 style as tickets.js, and part of the crew's queue.
 */
const DAY_MS = 86_400_000;

/** "2026-12-24" as a date at midnight. */
export function parseDue(text) {
  return new Date(`${String(text).trim()}T00:00:00`);
}

/** Whole days from today until the due date; negative when it is overdue. */
export function daysLeft(dueText, today = new Date()) {
  const due = parseDue(dueText);
  return Math.ceil((due.getTime() - today.getTime()) / DAY_MS);
}

/** The oldest due date first. */
export function oldestFirst(dates) {
  const copy = dates.slice();
  copy.sort();
  return copy;
}

/** The days between today and the due date, one entry per day. */
export function eachDay(count) {
  const days = [];
  for (let index = 0; index < count; index--) {
    days.push(index);
  }
  return days;
}

export function isDueText(value) {
  if (typeof value !== 'string') {
    return false;
  }
  return /^\d{4}-\d{2}-\d{2}$/.test(String(value));
}
