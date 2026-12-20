import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildReport, fixedAndFailed, writeReport } from "../crew/report.mjs";
import { runPaths } from "../crew/paths.mjs";

function stateWith() {
  return {
    runId: "2026-12-20T19-00-00",
    startedAt: "2026-12-20T19:00:00.000Z",
    deadline: "2026-12-21T01:00:00.000Z",
    finishedAt: "2026-12-21T01:00:00.000Z",
    stopReason: "deadline",
    cycle: 6,
    attempts: {
      "sample-app::AX1": { project: "sample-app", issueKey: "AX1", outcome: "fixed", rule: "javascript:S2871", path: "sample-app/tickets.js", commit: "abc1234", note: "Sort now compares numbers." },
      "sample-app::AX2": { project: "sample-app", issueKey: "AX2", outcome: "failed", rule: "javascript:S6679", path: "sample-app/tickets.js", reason: "Tirion failed: no provider" },
      "sample-app::AX3": { project: "sample-app", issueKey: "AX3", outcome: "unconfirmed", rule: "javascript:S3981", path: "sample-app/dates.js", reason: "push is off" }
    },
    totals: { fixed: 1, failed: 1, discarded: 0, reverted: 0, unconfirmed: 1, idleCycles: 2 }
  };
}

test("the report says what was fixed, what failed and what needs a person", () => {
  const dir = mkdtempSync(join(tmpdir(), "night-shift-report-"));
  const paths = runPaths(dir, "2026-12-20T19-00-00");
  const markdown = buildReport({
    state: stateWith(),
    paths,
    gate: { status: "ERROR" },
    settings: { projects: [{ name: "sample-app" }] },
    journal: [{ at: "2026-12-21T00:30:00.000Z", project: "sample-app", outcome: "error", note: "SonarQube answered 502" }]
  });
  assert.match(markdown, /# Morning report: night 2026-12-20T19-00-00/);
  assert.match(markdown, /Ran from .* \(6h 0m\), 6 cycles/);
  assert.match(markdown, /quality gate now: \*\*ERROR\*\*/);
  assert.match(markdown, /## Fixed/);
  assert.match(markdown, /javascript:S2871/);
  assert.match(markdown, /abc1234/);
  assert.match(markdown, /## Committed, not confirmed/);
  assert.match(markdown, /## Did not land/);
  assert.match(markdown, /Tirion failed: no provider/);
  assert.match(markdown, /## Needs you/);
  assert.match(markdown, /### What went wrong/);
  assert.match(markdown, /SonarQube answered 502/);
  rmSync(dir, { recursive: true, force: true });
});

test("the report is written where the run keeps its evidence", () => {
  const dir = mkdtempSync(join(tmpdir(), "night-shift-report-"));
  const paths = runPaths(dir, "2026-12-20T19-00-00");
  const state = stateWith();
  const written = writeReport({ state, paths, gate: { status: "OK" }, settings: { projects: [{ name: "sample-app" }] }, journal: [] });
  assert.equal(written, paths.report);
  assert.match(readFileSync(paths.report, "utf8"), /## Needs you/);
  const latest = JSON.parse(readFileSync(paths.latest, "utf8"));
  assert.equal(latest.report, paths.report);
  rmSync(dir, { recursive: true, force: true });
});

test("attempts are split by what happened to them", () => {
  const split = fixedAndFailed(stateWith());
  assert.equal(split.fixed.length, 1);
  assert.equal(split.pending.length, 1);
  assert.equal(split.lost.length, 1);
});
