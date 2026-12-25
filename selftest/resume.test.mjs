import assert from "node:assert/strict";
import test from "node:test";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runCycle } from "../crew/cycle.mjs";
import { createGit } from "../crew/gitops.mjs";
import { createGitHub } from "../crew/github.mjs";
import { resolveModel } from "../crew/model.mjs";
import { runPaths } from "../crew/paths.mjs";
import { createSonar } from "../crew/sonar.mjs";
import { createStateStore, emptyState } from "../crew/state.mjs";
import { makeTempRepo, recordingLog, startMockGithub, startMockSonar, testSettings, writeFakeTirion } from "./helpers.mjs";

const BRANCH = "crew/night-test-night";

const CHILD = fileURLToPath(new URL("./fixtures/cycle-child.mjs", import.meta.url));

function waitFor(predicate, timeoutMs = 15_000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const timer = setInterval(() => {
      if (predicate()) {
        clearInterval(timer);
        resolve();
      } else if (Date.now() - started > timeoutMs) {
        clearInterval(timer);
        reject(new Error("timed out waiting"));
      }
    }, 20);
  });
}

test("a process killed in the middle of a fix resumes the same cycle without scanning again", async () => {
  const repo = makeTempRepo("night-shift-resume-");
  const sonarMock = await startMockSonar({ gate: "ERROR" });
  const slowTirion = writeFakeTirion(repo.dir, { sleepMs: 30_000, name: "slow-tirion.mjs" });
  const fastTirion = writeFakeTirion(repo.dir, { sleepMs: 0, name: "fast-tirion.mjs" });
  const callsFile = join(mkdtempSync(join(tmpdir(), "night-shift-calls-")), "calls.txt");
  process.env.FAKE_TIRION_LOG = callsFile;
  try {
    const child = spawn(process.execPath, [CHILD, repo.dir, sonarMock.host, slowTirion, "1"], {
      stdio: "inherit",
      detached: true
    });
    await waitFor(() => existsSync(callsFile));
    // Kill the whole group, so the fake Tirion the child started dies with it: a real power cut.
    process.kill(-child.pid, "SIGKILL");
    await new Promise((resolve) => child.once("exit", resolve));

    const paths = runPaths(repo.dir, "resume-night");
    const saved = JSON.parse(readFileSync(paths.checkpoint("sample-app"), "utf8"));
    assert.equal(saved.cycle, 1);
    assert.deepEqual(saved.checkpoint.nextNodeIds, ["apply_fix"], "the checkpoint sits at the fix that was running");
    const scansBefore = sonarMock.state.requests.issues;
    assert.equal(scansBefore, 1, "the killed process scanned once");
    assert.equal(readFileSync(callsFile, "utf8").trim().split("\n").length, 1, "Tirion was called once before the kill");

    const log = recordingLog();
    const settings = testSettings({ root: repo.dir, sonarHost: sonarMock.host, fixerCommand: [process.execPath, fastTirion], push: false });
    const state = createStateStore(paths.state);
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

    assert.equal(result.resumed, true, "the second process continued the cycle");
    assert.equal(result.status, "succeeded");
    assert.equal(sonarMock.state.requests.issues, scansBefore, "the resume did not scan again");
    assert.equal(readFileSync(callsFile, "utf8").trim().split("\n").length, 2, "only the fix that was in flight ran again");
    assert.match(log.lines.join("\n"), /resume\s+sample-app: cycle 1 continues from the saved checkpoint \(next: apply_fix\)/);
    assert.equal(Object.keys(state.current.attempts).length, 1);
    assert.equal(state.current.attempts["sample-app::AX1"].outcome, "unconfirmed");
  } finally {
    delete process.env.FAKE_TIRION_LOG;
    await sonarMock.close();
    repo.remove();
  }
});

test("a finished cycle is not repeated by the next process", async () => {
  const repo = makeTempRepo("night-shift-repeat-");
  // Push on, and the pull request's gate is OK, which is what confirms the first cycle's fix.
  const sonarMock = await startMockSonar({ gate: "ERROR", prGate: "OK" });
  const githubMock = await startMockGithub({});
  const tirion = writeFakeTirion(repo.dir);
  try {
    const log = recordingLog();
    const settings = testSettings({ root: repo.dir, sonarHost: sonarMock.host, fixerCommand: [process.execPath, tirion], push: true });
    const paths = runPaths(repo.dir, "repeat-night");
    const state = createStateStore(paths.state);
    state.load(
      emptyState({
        runId: "repeat-night",
        startedAt: new Date().toISOString(),
        deadline: new Date(Date.now() + 3_600_000).toISOString(),
        hours: 1,
        intervalSeconds: 60
      })
    );
    const sonar = createSonar({ host: sonarMock.host, projectKey: "demo" });
    const git = createGit({ dir: repo.dir });
    const baseBranch = await git.currentBranch();
    await git.ensureBranch(BRANCH);
    state.setBranch({ branch: BRANCH, baseBranch });
    const github = createGitHub({ token: "test-token", repo: "demo/repo", apiBase: githubMock.url });
    const first = await runCycle({ settings, project: settings.projects[0], cycle: 1, paths, log, state, model: resolveModel({ log }), sonar, git, github });
    assert.equal(first.status, "succeeded");
    assert.equal(first.output.outcome, "fixed", "the pull request gate confirmed the fix, so the issue is retired");
    const attemptsAfterFirst = Object.keys(state.current.attempts).length;

    const reloaded = createStateStore(paths.state);
    reloaded.reload();
    const second = await runCycle({
      settings,
      project: settings.projects[0],
      cycle: 2,
      paths,
      log,
      state: reloaded,
      model: resolveModel({ log }),
      sonar,
      git,
      github
    });
    assert.equal(second.status, "succeeded");
    assert.notEqual(second.output.issueKey, "AX1", "the second cycle does not take the issue the first one fixed");
    assert.equal(reloaded.current.attempts["sample-app::AX1"].tries, 1, "the retired issue is never tried again");
    assert.equal(reloaded.wasAttempted("sample-app", "AX1"), true);
    assert.equal(attemptsAfterFirst, 1);
    assert.equal(githubMock.state.creates, 1, "both cycles share the night's one pull request");
  } finally {
    await sonarMock.close();
    await githubMock.close();
    repo.remove();
  }
});
