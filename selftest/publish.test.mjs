import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { baseBranchFor, nightBranchName } from "../crew/branch.mjs";
import { createGit } from "../crew/gitops.mjs";
import { createGitHub } from "../crew/github.mjs";
import { runPaths } from "../crew/paths.mjs";
import { buildPullRequestBody, publishNight } from "../crew/publish.mjs";
import { runNight } from "../crew/night.mjs";
import { resolveModel } from "../crew/model.mjs";
import { buildReport } from "../crew/report.mjs";
import { createSonar } from "../crew/sonar.mjs";
import { createStateStore, emptyState } from "../crew/state.mjs";
import { makeTempRepo, recordingLog, startMockGithub, startMockSonar, testSettings, writeFakeTirion } from "./helpers.mjs";

const BRANCH = "crew/night-test-night";

/** A repository with one commit on the night's branch, so there is something to open a PR for. */
async function repoWithNightBranch() {
  const repo = makeTempRepo("night-shift-publish-");
  const git = createGit({ dir: repo.dir });
  const baseBranch = await git.currentBranch();
  await git.ensureBranch(BRANCH);
  writeFileSync(join(repo.dir, "sample-app/tickets.js"), "\n// fixed by the crew\n", { flag: "a" });
  const messageFile = join(repo.dir, ".git", "night-shift-commit.txt");
  writeFileSync(messageFile, "crew: fix AX1 in sample-app\n");
  await git.stage(["sample-app"]);
  const commit = await git.commit(messageFile);
  if (commit.ok === false) throw new Error(`the test could not commit: ${commit.stderr}`);
  return { repo, git, baseBranch };
}

function nightState(paths, { runId = "test-night", branch = BRANCH, baseBranch = "main" } = {}) {
  const state = createStateStore(paths.state);
  state.load(
    emptyState({
      runId,
      startedAt: new Date().toISOString(),
      deadline: new Date(Date.now() + 3_600_000).toISOString(),
      hours: 1,
      intervalSeconds: 60
    })
  );
  state.setBranch({ branch, baseBranch });
  state.recordAttempt("sample-app", "AX1", "fixed", { rule: "javascript:S2871", path: "sample-app/tickets.js", commit: "abc1234" });
  return state;
}

async function publishContext({ merge, prGate, createStatus }) {
  const { repo, git, baseBranch } = await repoWithNightBranch();
  const sonarMock = await startMockSonar({ gate: "ERROR", prGate });
  const githubMock = await startMockGithub({ createStatus });
  const paths = runPaths(repo.dir, "test-night");
  const state = nightState(paths, { baseBranch });
  const log = recordingLog();
  const settings = testSettings({
    root: repo.dir,
    sonarHost: sonarMock.host,
    fixerCommand: ["tirion"],
    push: true,
    merge,
    github: { token: "test-token", repo: "demo/repo", apiBase: githubMock.url, mergeMethod: "merge" }
  });
  return {
    input: {
      settings,
      paths,
      log,
      state,
      sonar: createSonar({ host: sonarMock.host, projectKey: "demo" }),
      git,
      github: createGitHub({ token: "test-token", repo: "demo/repo", apiBase: githubMock.url })
    },
    repo,
    baseBranch,
    paths,
    state,
    log,
    settings,
    sonarMock,
    githubMock,
    close: async () => {
      await sonarMock.close();
      await githubMock.close();
      repo.remove();
    }
  };
}

function reportOf(context, pull) {
  return buildReport({
    state: context.state.current,
    paths: context.paths,
    gate: { status: "ERROR" },
    settings: { projects: [{ name: "sample-app" }] },
    pull,
    journal: []
  });
}

test("a night's branch is named after the night, and is safe as a git ref", () => {
  assert.equal(nightBranchName("2026-12-21T08-50-00"), "crew/night-2026-12-21T08-50-00");
  assert.equal(nightBranchName("my night"), "crew/night-my-night", "a --run-id with a space is made safe");
  assert.equal(nightBranchName("a/b"), "crew/night-a-b", "a slash inside the run id cannot make a second path segment");
  assert.equal(baseBranchFor("main", null), "main");
  assert.equal(baseBranchFor("crew/night-x", "trunk"), "trunk", "the branch the night saved wins");
});

test("a restart checks out the night's branch instead of making a second one", async () => {
  const repo = makeTempRepo("night-shift-branch-");
  const git = createGit({ dir: repo.dir });
  const baseBranch = await git.currentBranch();
  try {
    const first = await git.ensureBranch(BRANCH);
    assert.equal(first.created, true, "the first start makes the branch");
    await git.ensureBranch(baseBranch);
    const second = await git.ensureBranch(BRANCH);
    assert.equal(second.created, false, "the restart finds the branch it already made");
    assert.equal(await git.currentBranch(), BRANCH, "and works on it");
  } finally {
    repo.remove();
  }
});

test("the pull request body lists the fixes and their commit SHAs, and names where the gate comes from", () => {
  const body = buildPullRequestBody({
    state: {
      runId: "2026-12-21T08-50-00",
      attempts: {
        "sample-app::AX1": { issueKey: "AX1", rule: "javascript:S2871", path: "sample-app/tickets.js", outcome: "fixed", commit: "abc1234" },
        "sample-app::AX2": { issueKey: "AX2", rule: "javascript:S6679", path: "sample-app/tickets.js", outcome: "reverted" }
      }
    },
    branch: BRANCH,
    baseBranch: "main",
    commits: [
      { sha: "abc1234", subject: "crew: fix AX1 in sample-app" },
      { sha: "def5678", subject: "crew: fix AX2 in sample-app" }
    ]
  });
  assert.match(body, /`crew\/night-test-night` into `main`/);
  assert.match(body, /SonarQube gate: read from this pull request's own analysis/);
  assert.match(body, /`abc1234` crew: fix AX1 in sample-app/);
  assert.match(body, /`def5678` crew: fix AX2 in sample-app/);
  assert.match(body, /javascript:S2871/);
  assert.match(body, /javascript:S6679/);
  assert.match(body, /1 confirmed, 0 waiting for SonarQube, 1 did not land/);
  assert.match(body, /never pushes to `main`/);
});

test("with --merge off the pull request is left open for a person", async () => {
  const context = await publishContext({ merge: false, prGate: "OK" });
  try {
    const pull = await publishNight(context.input);
    assert.equal(pull.status, "open");
    assert.equal(pull.number, 1);
    assert.equal(pull.gate, "OK");
    assert.equal(context.githubMock.state.creates, 1);
    assert.deepEqual(context.githubMock.state.merges, [], "nothing was merged without --merge");
    assert.match(context.githubMock.state.lastBody.body, /crew\/night-test-night/);
    const report = reportOf(context, pull);
    assert.match(report, /## Pull request/);
    assert.match(report, /Merge pull request #1 when you are happy with it: https:\/\/github\.example\/demo\/repo\/pull\/1/);
  } finally {
    await context.close();
  }
});

test("a pull request gate that is not OK blocks the merge even with --merge on", async () => {
  const context = await publishContext({ merge: true, prGate: "ERROR" });
  try {
    const pull = await publishNight(context.input);
    assert.equal(pull.status, "open");
    assert.equal(pull.merged, false);
    assert.equal(pull.gate, "ERROR");
    assert.deepEqual(context.githubMock.state.merges, [], "a red pull request gate is never merged");
    const report = reportOf(context, pull);
    assert.match(report, /The pull request gate is ERROR, so nothing was merged/);
    assert.match(context.log.lines.join("\n"), /pull request #1: gate ERROR/);
  } finally {
    await context.close();
  }
});

test("--merge on with an OK gate merges the pull request", async () => {
  const context = await publishContext({ merge: true, prGate: "OK" });
  try {
    const pull = await publishNight(context.input);
    assert.equal(pull.status, "merged");
    assert.equal(pull.merged, true);
    assert.deepEqual(context.githubMock.state.merges, [1]);
    assert.equal(context.state.current.merged.sha, "merge1234");
    // A restart after the merge must not merge the same pull request twice.
    const again = await publishNight(context.input);
    assert.equal(again.status, "merged");
    assert.deepEqual(context.githubMock.state.merges, [1], "the pull request is merged once");
    const report = reportOf(context, pull);
    assert.ok(report.includes(`merged into \`${context.baseBranch}\``), report);
    assert.doesNotMatch(report, /Merge pull request #1/);
  } finally {
    await context.close();
  }
});

test("a restart finds the pull request the last run opened instead of making a second one", async () => {
  const context = await publishContext({ merge: false, prGate: "OK" });
  try {
    const first = await publishNight(context.input);
    assert.equal(first.number, 1);
    // A process that died between opening the pull request and writing it down leaves no number
    // in the state: the restart has to find it on GitHub.
    context.state.current.pullRequest = null;
    context.state.save();
    const second = await publishNight(context.input);
    assert.equal(second.number, first.number, "the same pull request is reused");
    assert.equal(context.githubMock.state.creates, 1, "only one pull request was ever created");
    assert.equal(context.githubMock.state.pulls.length, 1);
  } finally {
    await context.close();
  }
});

test("a token that cannot open pull requests fails in one line and leaves the branch pushed", async () => {
  const context = await publishContext({ merge: false, prGate: "OK", createStatus: 403 });
  try {
    const pull = await publishNight(context.input);
    assert.equal(pull.status, "failed");
    assert.match(pull.error, /Pull requests: write/);
    assert.equal(pull.error.split("\n").length, 1, "the failure is one line");
    assert.equal(await context.input.git.branchExists(BRANCH), true, "the branch is still there");
    const pushed = execFileSync("git", ["rev-parse", "--verify", `refs/remotes/origin/${BRANCH}`], {
      cwd: context.repo.dir,
      encoding: "utf8"
    }).trim();
    assert.match(pushed, /^[0-9a-f]{40}$/, "the branch is pushed even though no pull request was opened");
    const report = reportOf(context, pull);
    assert.match(report, /No pull request is open: .*Pull requests: write/);
  } finally {
    await context.close();
  }
});

test("a night with nothing on its branch opens no pull request", async () => {
  const repo = makeTempRepo("night-shift-publish-empty-");
  const git = createGit({ dir: repo.dir });
  const baseBranch = await git.currentBranch();
  await git.ensureBranch(BRANCH);
  const sonarMock = await startMockSonar({ gate: "OK", prGate: "OK" });
  const githubMock = await startMockGithub({});
  const paths = runPaths(repo.dir, "test-night");
  const state = nightState(paths, { baseBranch });
  const settings = testSettings({
    root: repo.dir,
    sonarHost: sonarMock.host,
    fixerCommand: ["tirion"],
    push: true,
    merge: false,
    github: { token: "test-token", repo: "demo/repo", apiBase: githubMock.url, mergeMethod: "merge" }
  });
  try {
    const pull = await publishNight({
      settings,
      paths,
      log: recordingLog(),
      state,
      sonar: createSonar({ host: sonarMock.host, projectKey: "demo" }),
      git,
      github: createGitHub({ token: "test-token", repo: "demo/repo", apiBase: githubMock.url })
    });
    assert.equal(pull.status, "empty");
    assert.equal(githubMock.state.creates, 0);
  } finally {
    await sonarMock.close();
    await githubMock.close();
    repo.remove();
  }
});

test("a whole night commits to its branch, never to the base branch, and opens one pull request", async () => {
  const repo = makeTempRepo("night-shift-night-publish-");
  const git = createGit({ dir: repo.dir });
  const baseBranch = await git.currentBranch();
  const baseHead = await git.head();
  await git.ensureBranch(BRANCH);
  const sonarMock = await startMockSonar({ gate: "ERROR", prGate: "OK" });
  const githubMock = await startMockGithub({});
  const tirion = writeFakeTirion(repo.dir);
  const paths = runPaths(repo.dir, "test-night");
  const state = nightState(paths, { baseBranch });
  const log = recordingLog();
  const settings = testSettings({
    root: repo.dir,
    sonarHost: sonarMock.host,
    fixerCommand: [process.execPath, tirion],
    push: true,
    merge: false,
    github: { token: "test-token", repo: "demo/repo", apiBase: githubMock.url, mergeMethod: "merge" }
  });
  try {
    const result = await runNight({
      settings,
      paths,
      log,
      state,
      model: resolveModel({ log }),
      sonar: createSonar({ host: sonarMock.host, projectKey: "demo" }),
      git,
      github: createGitHub({ token: "test-token", repo: "demo/repo", apiBase: githubMock.url }),
      shouldStop: () => false
    });
    assert.equal(result.pull.status, "open");
    assert.equal(githubMock.state.creates, 1, "one pull request for the night");

    // The fix is on the branch, and the base branch on the remote never moved.
    const onBranch = execFileSync("git", ["log", "--pretty=%s", `origin/${BRANCH}`], { cwd: repo.dir, encoding: "utf8" });
    assert.match(onBranch, /crew: fix AX\d in sample-app/, "the fix commit is on the branch");
    const baseAfter = execFileSync("git", ["rev-parse", "--short", `origin/${baseBranch}`], { cwd: repo.dir, encoding: "utf8" }).trim();
    assert.equal(baseAfter, baseHead, "nothing was pushed to the base branch");

    const report = reportOf({ state, paths }, result.pull);
    assert.match(report, /Merge pull request #1 when you are happy with it/);
    assert.match(report, /SonarQube pull request gate: \*\*OK\*\*/);
  } finally {
    await sonarMock.close();
    await githubMock.close();
    repo.remove();
  }
});

/** A whole night against the two stand-ins, so a test can read the order of the calls it made. */
async function runNightWithStandIns({ prGate, events } = {}) {
  const repo = makeTempRepo("night-shift-night-");
  const git = createGit({ dir: repo.dir });
  const baseBranch = await git.currentBranch();
  await git.ensureBranch(BRANCH);
  const sonarMock = await startMockSonar({ gate: "ERROR", prGate, events });
  const githubMock = await startMockGithub({ events });
  const tirion = writeFakeTirion(repo.dir);
  const paths = runPaths(repo.dir, "test-night");
  const state = nightState(paths, { baseBranch });
  const log = recordingLog();
  const settings = testSettings({
    root: repo.dir,
    sonarHost: sonarMock.host,
    fixerCommand: [process.execPath, tirion],
    push: true,
    merge: false,
    github: { token: "test-token", repo: "demo/repo", apiBase: githubMock.url, mergeMethod: "merge" }
  });
  const context = { paths, state, log, sonarMock, githubMock, result: undefined, publish: undefined, report: undefined };
  try {
    context.result = await runNight({
      settings,
      paths,
      log,
      state,
      model: resolveModel({ log }),
      sonar: createSonar({ host: sonarMock.host, projectKey: "demo" }),
      git,
      github: createGitHub({ token: "test-token", repo: "demo/repo", apiBase: githubMock.url }),
      shouldStop: () => false
    });
    // Read what the night wrote before the throwaway repository goes away.
    context.publish = JSON.parse(readFileSync(join(paths.cycle("sample-app", 1), "publish.json"), "utf8"));
    context.report = readFileSync(paths.report, "utf8");
  } finally {
    await sonarMock.close();
    await githubMock.close();
    repo.remove();
  }
  return context;
}

test("the pull request is opened before the first gate is read, and no branch is analysed", async () => {
  const events = [];
  const { result, publish, sonarMock, githubMock } = await runNightWithStandIns({ prGate: "OK", events });
  const created = events.indexOf("pr-create");
  const firstGateRead = events.indexOf("pr-gate");
  assert.notEqual(created, -1, "the night opened its pull request");
  assert.notEqual(firstGateRead, -1, "the night read the pull request's gate");
  assert.ok(created < firstGateRead, `the pull request exists before the first gate read: ${events.join(", ")}`);
  assert.equal(sonarMock.state.requests.analyses, 0, "no branch analysis is polled any more");
  assert.equal(sonarMock.state.branchGateRequests, 0, "no gate is read for the night's branch");
  assert.equal(sonarMock.state.requests.gate, 2, "only the base branch gate the scan and the report print");

  assert.equal(publish.outcome, "fixed", "the pull request gate confirmed the fix");
  assert.equal(publish.pull.number, 1);
  assert.equal(publish.pull.gate, "OK");
  assert.equal(githubMock.state.creates, 1, "one pull request for the night");
  assert.equal(result.pull.number, 1, "the end of the night reuses the pull request the cycle opened");
});

test("a pull request analysis that never appears leaves the fix unconfirmed, and the report says why in one line", async () => {
  // No prGate: the stand-in answers 404 for the pull request gate, exactly as SonarQube does before
  // it has analysed the pull request. That is pending, and it must not read as a failed fix.
  const { result, publish, report, state } = await runNightWithStandIns({ prGate: undefined });
  assert.equal(publish.outcome, "unconfirmed", "a pull request with no analysis yet does not confirm a fix");
  assert.match(publish.reason, /pull request #1 has no SonarQube analysis yet: its analysis did not appear within 5s/);
  assert.equal(publish.reason.split("\n").length, 1, "the reason is one line");
  assert.equal(result.pull.gate, "UNKNOWN");
  assert.equal(result.pull.gateSettled, false);

  assert.match(report, /## Committed, not confirmed/);
  assert.match(report, /pull request #1 has no SonarQube analysis yet: its analysis did not appear within 5s/);
  assert.match(report, /Check the pull request's analysis for the 1 fix/);
  const attempt = Object.values(state.current.attempts).find((candidate) => candidate.outcome === "unconfirmed");
  assert.notEqual(attempt, undefined, "the fix is recorded as unconfirmed, not as fixed");
});
