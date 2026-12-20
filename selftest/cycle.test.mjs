import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { runCycle } from "../crew/cycle.mjs";
import { createGit } from "../crew/gitops.mjs";
import { resolveModel } from "../crew/model.mjs";
import { readJsonLines, runPaths } from "../crew/paths.mjs";
import { createSonar } from "../crew/sonar.mjs";
import { createStateStore, emptyState } from "../crew/state.mjs";
import { makeTempRepo, recordingLog, startMockSonar, testSettings, writeFakeTirion } from "./helpers.mjs";

function freshState(paths) {
  const state = createStateStore(paths.state);
  state.load(
    emptyState({
      runId: "test-night",
      startedAt: new Date().toISOString(),
      deadline: new Date(Date.now() + 3_600_000).toISOString(),
      hours: 1,
      intervalSeconds: 60
    })
  );
  return state;
}

test("one cycle scans, fixes, checks, commits and records the work", async () => {
  const repo = makeTempRepo();
  const sonarMock = await startMockSonar({ gate: "ERROR" });
  const fake = writeFakeTirion(repo.dir);
  try {
    const log = recordingLog();
    const settings = testSettings({ root: repo.dir, sonarHost: sonarMock.host, fixerCommand: [process.execPath, fake], push: true });
    const paths = runPaths(repo.dir, "test-night");
    const state = freshState(paths);
    const sonar = createSonar({ host: sonarMock.host, projectKey: "demo" });
    const git = createGit({ dir: repo.dir });
    const model = resolveModel({ log });

    const result = await runCycle({ settings, project: settings.projects[0], cycle: 1, paths, log, state, model, sonar, git });

    assert.equal(result.status, "succeeded", JSON.stringify(result.output));
    assert.equal(result.output.issueKey, "AX1", "the most severe issue is the one the crew takes");
    assert.equal(result.output.outcome, "fixed");

    const attempt = state.current.attempts["sample-app::AX1"];
    assert.equal(attempt.outcome, "fixed");
    assert.equal(attempt.rule, "javascript:S2871");

    const journal = readJsonLines(paths.journal);
    assert.equal(journal.length, 1);
    assert.equal(journal[0].issueKey, "AX1");

    const edited = readFileSync(join(repo.dir, "sample-app/tickets.js"), "utf8");
    assert.match(edited, /fixed by the fake Tirion/);

    const logLine = execFileSync("git", ["log", "-1", "--pretty=%s"], { cwd: repo.dir, encoding: "utf8" }).trim();
    assert.match(logLine, /AX1/);
    const branch = execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: repo.dir, encoding: "utf8" }).trim();
    const pushed = execFileSync("git", ["log", "-1", "--pretty=%s", `origin/${branch}`], { cwd: repo.dir, encoding: "utf8" }).trim();
    assert.match(pushed, /AX1/, "the fix reached the remote");

    const text = log.lines.join("\n");
    assert.match(text, /scan\s+sample-app: 3 open, 3 in scope, 3 to try/);
    assert.match(text, /check\s+sample-app: npm run check passed/);
    assert.match(text, /publish\s+sample-app: fixed/);
    assert.match(text, /cycle\s+sample-app: cycle 1 done \(fixed\)/);
    assert.match(text, /checkpoint\s+sample-app: cycle 1 saved after superstep/);
  } finally {
    await sonarMock.close();
    repo.remove();
  }
});

test("a cycle with nothing to fix records an idle cycle", async () => {
  const repo = makeTempRepo();
  const sonarMock = await startMockSonar({ gate: "OK", issues: [] });
  const fake = writeFakeTirion(repo.dir);
  try {
    const log = recordingLog();
    const settings = testSettings({ root: repo.dir, sonarHost: sonarMock.host, fixerCommand: [process.execPath, fake], push: true });
    const paths = runPaths(repo.dir, "quiet-night");
    const state = freshState(paths);
    const sonar = createSonar({ host: sonarMock.host, projectKey: "demo" });
    const result = await runCycle({
      settings,
      project: settings.projects[0],
      cycle: 1,
      paths,
      log,
      state,
      model: resolveModel({ log }),
      sonar,
      git: createGit({ dir: repo.dir })
    });
    assert.equal(result.status, "succeeded");
    assert.equal(state.current.totals.idleCycles, 1);
    assert.equal(Object.keys(state.current.attempts).length, 0);
    assert.match(log.lines.join("\n"), /nothing to fix this cycle/);
  } finally {
    await sonarMock.close();
    repo.remove();
  }
});

test("a fix whose checks fail is thrown away and never committed", async () => {
  const repo = makeTempRepo();
  const sonarMock = await startMockSonar({ gate: "ERROR" });
  const fake = writeFakeTirion(repo.dir);
  try {
    const log = recordingLog();
    const settings = testSettings({ root: repo.dir, sonarHost: sonarMock.host, fixerCommand: [process.execPath, fake], push: true });
    settings.projects[0].checkCommand = ["node", "-e", "process.exit(1)"];
    const paths = runPaths(repo.dir, "broken-night");
    const state = freshState(paths);
    const result = await runCycle({
      settings,
      project: settings.projects[0],
      cycle: 1,
      paths,
      log,
      state,
      model: resolveModel({ log }),
      sonar: createSonar({ host: sonarMock.host, projectKey: "demo" }),
      git: createGit({ dir: repo.dir })
    });
    assert.equal(result.status, "succeeded");
    assert.equal(result.output.outcome, "discarded");
    assert.equal(state.current.attempts["sample-app::AX1"].outcome, "discarded");
    const edited = readFileSync(join(repo.dir, "sample-app/tickets.js"), "utf8");
    assert.doesNotMatch(edited, /fixed by the fake Tirion/);
    const logText = execFileSync("git", ["log", "--oneline"], { cwd: repo.dir, encoding: "utf8" }).trim();
    assert.equal(logText.split("\n").length, 1, "nothing new was committed");
  } finally {
    await sonarMock.close();
    repo.remove();
  }
});
