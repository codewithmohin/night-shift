/**
 * The sample app is the crew's work queue, so its defects are part of the project's contract:
 * if one of them quietly disappears, the crew has less real work to do and this test says so.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PROJECT_ROOT } from "./helpers.mjs";

const DEFECTS = [
  { file: "sample-app/tickets.js", rule: "javascript:S2871", pattern: /copy\.sort\(\);/ },
  { file: "sample-app/tickets.js", rule: "javascript:S6679", pattern: /if \(isNaN\(number\)\)/ },
  { file: "sample-app/tickets.js", rule: "javascript:S3981", pattern: /tickets\.length >= 0/ },
  { file: "sample-app/tickets.js", rule: "javascript:S1751", pattern: /for \(const ticket of tickets\) \{\n\s+return ticket\.id/ },
  { file: "sample-app/tickets.js", rule: "javascript:S2123", pattern: /total = total\+\+/ },
  { file: "sample-app/tickets.js", rule: "javascript:S2688", pattern: /ticket\.priority === NaN/ },
  { file: "sample-app/tickets.js", rule: "javascript:S4125", pattern: /=== "strng"/ },
  { file: "sample-app/tickets.js", rule: "javascript:S930", pattern: /formatLine\(ticket\.id, ticket\.title, ticket\.priority\)/ },
  { file: "sample-app/tickets.js", rule: "javascript:S2201", pattern: /tickets\.map\(\(ticket\) => \{/ },
  { file: "sample-app/dates.js", rule: "javascript:S2871", pattern: /copy\.sort\(\);/ },
  { file: "sample-app/dates.js", rule: "javascript:S2251", pattern: /index < count; index--/ },
  { file: "sample-app/dates.js", rule: "javascript:S4125", pattern: /=== "strng"/ },
  { file: "sample-app/report.js", rule: "javascript:S930", pattern: /formatAmount\(ticket\.priority, "P", 2\)/ },
  { file: "sample-app/report.js", rule: "javascript:S6959", pattern: /\.reduce\(\(sum, ticket\) => sum \+ ticket\.priority\)/ },
  { file: "sample-app/report.js", rule: "javascript:S905", pattern: /ticket\.tags\.length;\n/ },
  { file: "sample-app/report.js", rule: "javascript:S1763", pattern: /PRIORITIES\[2\];\n\s+return "unknown";/ },
  { file: "sample-app/report.js", rule: "javascript:S1862", pattern: /else if \(ticket\.priority <= 1\)/ },
  { file: "sample-app/report.js", rule: "javascript:S1244", pattern: /ratio === 0\.1/ }
];

test("every issue the crew is meant to find is still in the sample app", () => {
  for (const defect of DEFECTS) {
    const source = readFileSync(join(PROJECT_ROOT, defect.file), "utf8");
    assert.match(source, defect.pattern, `${defect.rule} is missing from ${defect.file}`);
  }
  assert.equal(DEFECTS.length, 18, "the queue has 18 issues");
});

test("the sample app's own tests pass, so the crew starts from a green baseline", () => {
  // Node refuses to start a second test runner inside a test file unless this is cleared.
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const run = spawnSync("npm", ["run", "check"], { cwd: PROJECT_ROOT, encoding: "utf8", env });
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  assert.match(`${run.stdout}${run.stderr}`, /fail 0/);
});
