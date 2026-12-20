/**
 * The numbers and labels the order desk prints on its paperwork.
 */

/** An amount as the desk prints it: the currency first, then two decimals. */
export function formatMoney(amount, currency) {
  return `${currency}${Number(amount).toFixed(2)}`;
}

/** What one order line costs. */
export function linePrice(line) {
  return formatMoney(line.price, "INR");
}

/** The discount a customer tier gets, as a percentage of the order. */
export function discountFor(tier) {
  if (tier === "gold") {
    return 15;
  }
  return 0;
}

/** The rate a step maps to, or null when the step is not a number. */
export function rateOrNull(step) {
  const rate = Number(step);
  if (Number.isNaN(rate)) {
    return null;
  }
  return rate;
}

/** Whether a step sits exactly on the one-in-ten boundary the SLA is written against. */
export function isAtBoundary(step) {
  const ratio = step / 10;
  // Use a tolerance to check for floating-point equality
  return Math.abs(ratio - 0.1) < Number.EPSILON * 10;
}
