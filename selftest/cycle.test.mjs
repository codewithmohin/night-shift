import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { runCycle } from "../crew/cycle.mjs";
import { createGit } from "../crew/gitops.mjs";
import { createGitHub } from "../crew/github.mjs";
import { resolveModel } from "../crew/model.mjs";
import { readJsonLines, runPaths } from "../crew/paths.mjs";
import { createSonar } from "../crew/sonar.mjs";
import { createStateStore, emptyState } from "../crew/state.mjs";
import { makeTempRepo, recordingLog, startMockGithub, startMockSonar, testSettings, writeFakeTirion } from "./helpers.mjs";

const BRANCH = "crew/night-test-night";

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

test("one cycle scans, fixes, checks, commits, opens the pull request and records the work", async () => {
  const repo = makeTempRepo();
  // The pull request's own analysis is the one that confirms a fix: the branch is never analysed.
  const sonarMock = await startMockSonar({ gate: "ERROR", prGate: "OK" });
  const githubMock = await startMockGithub({});
  const fake = writeFakeTirion(repo.dir);
  try {
    const log = recordingLog();
    const settings = testSettings({ root: repo.dir, sonarHost: sonarMock.host, fixerCommand: [process.execPath, fake], push: true });
    const paths = runPaths(repo.dir, "test-night");
    const state = freshState(paths);
    const sonar = createSonar({ host: sonarMock.host, projectKey: "demo" });
    const git = createGit({ dir: repo.dir });
    const baseBranch = await git.currentBranch();
    await git.ensureBranch(BRANCH);
    state.setBranch({ branch: BRANCH, baseBranch });
    const model = resolveModel({ log });

    const result = await runCycle({
      settings,
      project: settings.projects[0],
      cycle: 1,
      paths,
      log,
      state,
      model,
      sonar,
      git,
      github: createGitHub({ token: "test-token", repo: "demo/repo", apiBase: githubMock.url })
    });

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
    assert.equal(githubMock.state.creates, 1, "the cycle opened the night's pull request");
    assert.equal(sonarMock.state.requests.analyses, 0, "the cycle never waited for a branch analysis");
  } finally {
    await sonarMock.close();
    await githubMock.close();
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

test("an attempt that never reached a result is taken again next cycle instead of being skipped", async () => {
  const repo = makeTempRepo();
  const sonarMock = await startMockSonar({ gate: "ERROR" });
  const fake = writeFakeTirion(repo.dir);
  try {
    const log = recordingLog();
    // Push off, so SonarQube never confirms the change: the outcome of the attempt is unknown.
    const settings = testSettings({ root: repo.dir, sonarHost: sonarMock.host, fixerCommand: [process.execPath, fake], push: false });
    const paths = runPaths(repo.dir, "retry-night");
    const state = freshState(paths);
    const sonar = createSonar({ host: sonarMock.host, projectKey: "demo" });
    const git = createGit({ dir: repo.dir });
    const model = resolveModel({ log });

    const first = await runCycle({ settings, project: settings.projects[0], cycle: 1, paths, log, state, model, sonar, git });
    assert.equal(first.status, "succeeded");
    assert.equal(first.output.outcome, "committed");
    const attempt = state.current.attempts["sample-app::AX1"];
    assert.equal(attempt.outcome, "unconfirmed");
    assert.equal(attempt.retired, false, "an unconfirmed attempt does not end the issue's night");

    const second = await runCycle({ settings, project: settings.projects[0], cycle: 2, paths, log, state, model, sonar, git });
    assert.equal(second.status, "succeeded");
    assert.equal(second.output.issueKey, "AX1", "the issue the crew could not confirm is taken again");
    const scan = JSON.parse(readFileSync(join(paths.cycle("sample-app", 2), "scan.json"), "utf8"));
    assert.equal(scan.candidateCount, 3);
    assert.equal(scan.issues.some((issue) => issue.key === "AX1"), true, "the unconfirmed issue is offered again");
    assert.equal(scan.retrying.length, 1);
    assert.equal(scan.retrying[0].key, "AX1");
    assert.equal(scan.skipped.length, 0);
    assert.match(log.lines.join("\n"), /left unfinished earlier tonight, so they are tried again/);
  } finally {
    await sonarMock.close();
    repo.remove();
  }
});

test("a cancelled run leaves the issue in the queue and takes its half-made change away", async () => {
  const repo = makeTempRepo();
  const sonarMock = await startMockSonar({ gate: "ERROR" });
  const fake = writeFakeTirion(repo.dir, { exitCode: 130 });
  try {
    const log = recordingLog();
    const settings = testSettings({ root: repo.dir, sonarHost: sonarMock.host, fixerCommand: [process.execPath, fake], push: true });
    const paths = runPaths(repo.dir, "cancelled-night");
    const state = freshState(paths);
    const sonar = createSonar({ host: sonarMock.host, projectKey: "demo" });
    const git = createGit({ dir: repo.dir });
    const model = resolveModel({ log });

    const first = await runCycle({ settings, project: settings.projects[0], cycle: 1, paths, log, state, model, sonar, git });
    assert.equal(first.status, "succeeded");
    const attempt = state.current.attempts["sample-app::AX1"];
    assert.equal(attempt.outcome, "cancelled");
    assert.equal(attempt.retired, false, "a cancelled attempt does not end the issue's night");
    assert.equal(state.wasAttempted("sample-app", "AX1"), false);
    assert.match(log.lines.join("\n"), /Tirion was cancelled/);
    const source = readFileSync(join(repo.dir, "sample-app/tickets.js"), "utf8");
    assert.doesNotMatch(source, /fixed by the fake Tirion/, "the half-made change was thrown away");

    const second = await runCycle({ settings, project: settings.projects[0], cycle: 2, paths, log, state, model, sonar, git });
    assert.equal(second.status, "succeeded");
    assert.equal(second.output.issueKey, "AX1", "the next cycle takes the same issue again");
  } finally {
    await sonarMock.close();
    repo.remove();
  }
});
