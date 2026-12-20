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
 * does not report on this project, kept so the sample app stays a realistic queue.
 */
const DEFECTS = [
  { file: "sample-app/tickets.js", rule: "javascript:S2871", pattern: /copy\.sort\(\);/ },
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
  assert.equal(DEFECTS.length, 5, "the sample app still has 5 of its 2021-style defects");
});

/**
 * The second queue: ten defects, one per rule the crew already fixes, each on the line SonarQube
 * reports it on. The rule, the file and the line are the contract; the pattern says what the
 * defect is. A fix that removes a defect from this list is expected; one that removes it by
 * deleting the code around it is not.
 */
const QUEUE = [
  { file: "sample-app-2/orders.js", line: 28, rule: "javascript:S7773", pattern: /if \(isNaN\(number\)\)/ },
  { file: "sample-app-2/orders.js", line: 36, rule: "javascript:S1751", pattern: /for \(const line of lines\)/ },
  { file: "sample-app-2/orders.js", line: 46, rule: "javascript:S2123", pattern: /total = total\+\+/ },
  { file: "sample-app-2/stock.js", line: 7, rule: "javascript:S4125", pattern: /typeof entry\.units === "String"/ },
  { file: "sample-app-2/stock.js", line: 17, rule: "javascript:S1862", pattern: /else if \(entry\.units <= 1\)/ },
  { file: "sample-app-2/stock.js", line: 25, rule: "javascript:S905", pattern: /^\s*entry\.units;$/ },
  { file: "sample-app-2/format.js", line: 12, rule: "javascript:S930", pattern: /formatMoney\(line\.price, "INR", 2\)/ },
  { file: "sample-app-2/format.js", line: 21, rule: "javascript:S1763", pattern: /return 5;/ },
  { file: "sample-app-2/format.js", line: 27, rule: "javascript:S2688", pattern: /if \(rate === Number\.NaN\)/ },
  { file: "sample-app-2/format.js", line: 36, rule: "javascript:S1244", pattern: /return ratio === 0\.1;/ }
];

test("the second queue still has its ten defects, one per rule, on the lines SonarQube reports", () => {
  for (const defect of QUEUE) {
    const lines = readFileSync(join(PROJECT_ROOT, defect.file), "utf8").split("\n");
    assert.match(lines[defect.line - 1] ?? "", defect.pattern, `${defect.rule} is missing from ${defect.file}:${defect.line}`);
  }
  assert.equal(QUEUE.length, 10, "the second queue has ten defects");
  assert.equal(new Set(QUEUE.map((defect) => defect.rule)).size, 10, "each rule appears once");
});

test("the sample app's own tests pass, so the crew starts from a green baseline", () => {
  // Node refuses to start a second test runner inside a test file unless this is cleared.
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const run = spawnSync("npm", ["run", "check"], { cwd: PROJECT_ROOT, encoding: "utf8", env });
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  assert.match(`${run.stdout}${run.stderr}`, /fail 0/);
});
