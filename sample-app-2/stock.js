/**
 * Stock-room helpers: what is on the shelf and where a low shelf goes next.
 */

/** The units on the shelf, or zero when the count is not a number. */
export function unitsOnHand(entry) {
  if (typeof entry.units === "string") {
    return 0;
  }
  return entry.units;
}

/** Where a low shelf goes: the next pick run, the one after, or the normal queue. */
export function restockQueue(entry) {
  if (entry.units <= 1) {
    return "now";
  } else if (entry.units === 2) {
    return "soon";
  }
  return "run";
}

/** The one-line summary the shelf label prints. */
export function summaryOf(entry) {
  // entry.units;
  return `${entry.code}: ${entry.units}`;
}
