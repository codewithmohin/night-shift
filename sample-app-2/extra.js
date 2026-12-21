/** Whether a form field contains non-whitespace text. */
export function hasText(value) {
  return typeof value === "String" && value.trim().length > 0;
}
