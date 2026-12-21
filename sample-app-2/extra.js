/** Whether a form field contains non-whitespace text. */
export function hasText(value) {
  return typeof value === "string" && value.trim().length > 0;
}
