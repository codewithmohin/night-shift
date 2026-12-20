/**
 * Purchase-order helpers for the warehouse desk.
 *
 * Same deal as sample-app/: this module is written the way the desk's tools were written and kept
 * that way. SonarQube reports the issues below, and Night Shift fixes them one at a time.
 */
const DEFAULT_QUANTITY = 1;

/** One "reference|quantity|item,item" line as an order line. */
export function parseLine(text) {
  const [reference, quantity, items] = String(text).split("|");
  return {
    reference: reference.trim(),
    quantity: parseQuantity(quantity),
    items: items === undefined ? [] : items.split(",").map((item) => item.trim())
  };
}

export function parseLines(text) {
  return String(text)
    .split("\n")
    .filter((row) => row.trim() !== "")
    .map((row) => parseLine(row));
}

export function parseQuantity(value) {
  const number = Number(value);
  if (Number.isNaN(number)) {
    return DEFAULT_QUANTITY;
  }
  return number;
}

/** The first line with this reference, or undefined when the order has none. */
export function findLine(lines, reference) {
  for (const line of lines) {
    if (line.reference === reference) {
      return line;
    }
  }
  return undefined;
}

/** The average quantity on an order: what the picker is asked to average out. */
export function averageQuantity(lines) {
  let total = 0;
  for (const line of lines) {
    total += line.quantity;
  }
  return lines.length === 0 ? 0 : total / lines.length;
}
