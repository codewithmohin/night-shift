/**
 * The two sample apps are the crew's work queue, so their defects are part of the project's
 * contract: if one of them quietly disappears, the crew has less real work to do and this test
 * says so.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PROJECT_ROOT } from "./helpers.mjs";

/**
 * What is still in the sample app after 2026-12-20. On that day the twelve defects that blocked
 * the SonarQube quality gate (javascript:S2251, S905, S930, S1763, S1862, S1244, S1751, S2123,
 * S2688, S4125 across tickets.js, dates.js and report.js) were fixed for real, so they are gone
 * from this list. The crew itself then took the last `isNaN` in tickets.js (javascript:S7773) off
 * the queue, which is why the S6679 entry that used to sit here is gone as well: the code now
 * calls `Number.isNaN`. What remains is the rest of the crew's playground, the defects SonarQube
 * does not report on this project, kept so the sample app stays a realistic queue. One new S4125
 * issue in sample-app-2/extra.js is the active fixture for the next run.
 */
const DEFECTS = [
  { file: "sample-app/tickets.js", rule: "javascript:S2871", pattern: /copy\.sort\(\);/ },
  { file: "sample-app/tickets.js", rule: "javascript:S3981", pattern: /tickets\.length >= 0/ },
  { file: "sample-app/tickets.js", rule: "javascript:S2201", pattern: /tickets\.map\(\(ticket\) => \{/ },
  { file: "sample-app/dates.js", rule: "javascript:S2871", pattern: /copy\.sort\(\);/ },
  { file: "sample-app/report.js", rule: "javascript:S6959", pattern: /\.reduce\(\(sum, ticket\) => sum \+ ticket\.priority\)/ },
  { file: "sample-app-2/extra.js", rule: "javascript:S4125", pattern: /typeof value === "String"/ }
];

test("every tracked sample-app defect is still present", () => {
  for (const defect of DEFECTS) {
    const source = readFileSync(join(PROJECT_ROOT, defect.file), "utf8");
    assert.match(source, defect.pattern, `${defect.rule} is missing from ${defect.file}`);
  }
  assert.equal(DEFECTS.length, 6, "the tracked sample apps still have 6 guarded defects");
});

/**
 * The second queue: the ten defects the crew was given, and the fix that closed each one. On the
 * night of 2026-12-20 the crew fixed them and SonarQube closed them, so the queue is empty now.
 * This test pins each fix, so a defect that comes back is reported instead of quietly costing the
 * crew its work.
 */
const FIXED = [
  { file: "sample-app-2/orders.js", rule: "javascript:S7773", fixed: /if \(Number\.isNaN\(number\)\)/, was: /if \(isNaN\(number\)\)/ },
  { file: "sample-app-2/orders.js", rule: "javascript:S1751", fixed: /if \(line\.reference === reference\) \{\n\s*return line;/, was: /for \(const line of lines\) \{\n\s*return line;/ },
  { file: "sample-app-2/orders.js", rule: "javascript:S2123", fixed: /total \+= line\.quantity;/, was: /total = total\+\+/ },
  { file: "sample-app-2/stock.js", rule: "javascript:S4125", fixed: /typeof entry\.units === "string"/, was: /typeof entry\.units === "String"/ },
  { file: "sample-app-2/stock.js", rule: "javascript:S1862", fixed: /else if \(entry\.units === 2\)/, was: /else if \(entry\.units <= 1\)/ },
  { file: "sample-app-2/stock.js", rule: "javascript:S905", fixed: /return `\$\{entry\.code\}/, was: /^\s*entry\.units;$/m },
  { file: "sample-app-2/format.js", rule: "javascript:S930", fixed: /formatMoney\(line\.price, "INR"\)/, was: /formatMoney\(line\.price, "INR", 2\)/ },
  { file: "sample-app-2/format.js", rule: "javascript:S1763", fixed: /if \(tier === "gold"\) \{[\s\S]*?return 0;/, was: /return 5;/ },
  { file: "sample-app-2/format.js", rule: "javascript:S2688", fixed: /if \(Number\.isNaN\(rate\)\)/, was: /rate === Number\.NaN/ },
  { file: "sample-app-2/format.js", rule: "javascript:S1244", fixed: /Math\.abs\(ratio - 0\.1\) < Number\.EPSILON/, was: /return ratio === 0\.1;/ }
];

test("the second queue's ten fixes are in place, one per rule", () => {
  for (const defect of FIXED) {
    const source = readFileSync(join(PROJECT_ROOT, defect.file), "utf8");
    assert.match(source, defect.fixed, `the fix for ${defect.rule} is missing from ${defect.file}`);
  }
  assert.equal(FIXED.length, 10, "ten fixes, one per rule the crew worked");
  assert.equal(new Set(FIXED.map((defect) => defect.rule)).size, 10, "each rule appears once");
});

test("none of the ten defects has come back", () => {
  for (const defect of FIXED) {
    const source = readFileSync(join(PROJECT_ROOT, defect.file), "utf8");
    assert.doesNotMatch(source, defect.was, `${defect.rule} is back in ${defect.file}`);
  }
});

test("the sample app's own tests pass, so the crew starts from a green baseline", () => {
  // Node refuses to start a second test runner inside a test file unless this is cleared.
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const run = spawnSync("npm", ["run", "check"], { cwd: PROJECT_ROOT, encoding: "utf8", env });
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  assert.match(`${run.stdout}${run.stderr}`, /fail 0/);
});
