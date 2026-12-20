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

/**
 * What is still in the sample app after 2026-12-20. On that day the twelve defects that blocked
 * the SonarQube quality gate (javascript:S2251, S905, S930, S1763, S1862, S1244, S1751, S2123,
 * S2688, S4125 across tickets.js, dates.js and report.js) were fixed for real, so they are gone
 * from this list. What remains is the rest of the crew's playground: the defects SonarQube does
 * not report on this project, kept so the sample app stays a realistic queue.
 */
const DEFECTS = [
  { file: "sample-app/tickets.js", rule: "javascript:S2871", pattern: /copy\.sort\(\);/ },
  { file: "sample-app/tickets.js", rule: "javascript:S6679", pattern: /if \(isNaN\(number\)\)/ },
  { file: "sample-app/tickets.js", rule: "javascript:S3981", pattern: /tickets\.length >= 0/ },
  { file: "sample-app/tickets.js", rule: "javascript:S2201", pattern: /tickets\.map\(\(ticket\) => \{/ },
  { file: "sample-app/dates.js", rule: "javascript:S2871", pattern: /copy\.sort\(\);/ },
  { file: "sample-app/report.js", rule: "javascript:S6959", pattern: /\.reduce\(\(sum, ticket\) => sum \+ ticket\.priority\)/ }
];

test("every issue the crew is meant to find is still in the sample app", () => {
  for (const defect of DEFECTS) {
    const source = readFileSync(join(PROJECT_ROOT, defect.file), "utf8");
    assert.match(source, defect.pattern, `${defect.rule} is missing from ${defect.file}`);
  }
  assert.equal(DEFECTS.length, 6, "the sample app still has 6 of its 2021-style defects");
});

test("the sample app's own tests pass, so the crew starts from a green baseline", () => {
  // Node refuses to start a second test runner inside a test file unless this is cleared.
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const run = spawnSync("npm", ["run", "check"], { cwd: PROJECT_ROOT, encoding: "utf8", env });
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  assert.match(`${run.stdout}${run.stderr}`, /fail 0/);
});
