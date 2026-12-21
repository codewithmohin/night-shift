import assert from "node:assert/strict";
import test from "node:test";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { CURRENT_NIGHT, nightIsOpen, pickRunId, rememberNight } from "../crew/night-id.mjs";
import { makeTempRepo, startMockSonar, writeFakeTirion } from "./helpers.mjs";

const RUN = fileURLToPath(new URL("../crew/run.mjs", import.meta.url));

/** Run the crew's own command, asynchronously: the SonarQube stand-in lives in this process. */
function runCrew(args, options) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [RUN, ...args], { cwd: options.cwd, env: options.env });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    const timer = setTimeout(() => child.kill("SIGKILL"), 60_000);
    child.on("close", (status) => {
      clearTimeout(timer);
      resolve({ status, stdout, stderr });
    });
  });
}

test("an unfinished night is picked up again, a finished one is not", () => {
  const root = mkdtempSync(join(tmpdir(), "night-shift-id-"));
  assert.equal(pickRunId({ root, newId: "fresh" }), "fresh", "no pointer yet");

  rememberNight(root, "night-a");
  mkdirSync(join(root, "runs", "night-a"), { recursive: true });
  writeFileSync(join(root, "runs", "night-a", "state.json"), JSON.stringify({ runId: "night-a", finishedAt: null }));
  assert.equal(pickRunId({ root, newId: "fresh" }), "night-a", "the open night is continued");

  writeFileSync(join(root, "runs", "night-a", "state.json"), JSON.stringify({ runId: "night-a", finishedAt: "2026-12-21T01:00:00.000Z" }));
  assert.equal(pickRunId({ root, newId: "fresh" }), "fresh", "a finished night is not reopened");

  // A night whose deadline has passed cannot work any more: the next start opens a new one.
  writeFileSync(
    join(root, "runs", "night-a", "state.json"),
    JSON.stringify({ runId: "night-a", finishedAt: null, deadline: "2026-12-20T01:00:00.000Z" })
  );
  assert.equal(pickRunId({ root, newId: "fresh", now: () => Date.parse("2026-12-21T00:00:00.000Z") }), "fresh");
  const later = Date.parse("2026-12-21T00:00:00.000Z");
  assert.equal(nightIsOpen({ finishedAt: null, deadline: "2026-12-22T01:00:00.000Z" }, later), true);
  assert.equal(nightIsOpen({ finishedAt: null }, 0), true, "an older state file with no deadline is still open");
  assert.equal(nightIsOpen({ finishedAt: "2026-12-21T01:00:00.000Z", deadline: "2026-12-22T01:00:00.000Z" }, 0), false);

  assert.equal(pickRunId({ root, requested: "named", newId: "fresh" }), "named", "--run-id always wins");
  assert.equal(JSON.parse(readFileSync(join(root, "runs", CURRENT_NIGHT), "utf8")).runId, "night-a");
  rmSync(root, { recursive: true, force: true });
});

test("the command runs a whole night and writes the log and the report", async () => {
  const repo = makeTempRepo("night-shift-cli-");
  const sonarMock = await startMockSonar({ gate: "ERROR" });
  const tirion = writeFakeTirion(repo.dir);
  try {
    const env = {
      ...process.env,
      SONAR_PROJECT_KEY: "demo",
      SONAR_HOST_URL: sonarMock.host,
      SONAR_TOKEN: "",
      TIRION_BIN: `${process.execPath} ${tirion}`,
      GIT_PUSH: "0",
      OMEGA_LIVE_MODEL: "",
      // The Tirion stand-in logs its calls here, outside the repository the crew keeps clean.
      FAKE_TIRION_LOG: join(mkdtempSync(join(tmpdir(), "night-shift-cli-calls-")), "calls.txt")
    };
    const run = await runCrew(["--once", "--quiet"], { cwd: repo.dir, env });
    assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);

    const nights = readdirSync(join(repo.dir, "runs")).filter((name) => !name.endsWith(".json"));
    assert.equal(nights.length, 1);
    const night = join(repo.dir, "runs", nights[0]);
    const log = readFileSync(join(night, "night-shift.log"), "utf8");
    assert.match(log, /scan\s+sample-app: 3 open, 3 in scope, 3 to try/);
    assert.match(log, /done\s+night .* finished: once/);
    const report = readFileSync(join(night, "morning-report.md"), "utf8");
    assert.match(report, /# Morning report/);
    const state = JSON.parse(readFileSync(join(night, "state.json"), "utf8"));
    assert.equal(state.stopReason, "once");
    assert.equal(state.attempts["sample-app::AX1"].outcome, "unconfirmed");

    const second = await runCrew(["--once", "--quiet"], { cwd: repo.dir, env });
    assert.equal(second.status, 0, `${second.stdout}\n${second.stderr}`);
    const after = readdirSync(join(repo.dir, "runs")).filter((name) => !name.endsWith(".json"));
    assert.equal(after.length, 2, "a second start opens a new night instead of reopening the finished one");
    assert.equal(existsSync(join(repo.dir, "runs", CURRENT_NIGHT)), true);
  } finally {
    await sonarMock.close();
    repo.remove();
  }
});
