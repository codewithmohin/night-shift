import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, readFileSync } from "node:fs";
import { runNight } from "../crew/night.mjs";
import { resolveModel } from "../crew/model.mjs";
import { runPaths } from "../crew/paths.mjs";
import { createSonar } from "../crew/sonar.mjs";
import { createStateStore, emptyState } from "../crew/state.mjs";
import { createGit } from "../crew/gitops.mjs";
import { makeTempRepo, recordingLog, startMockSonar, testSettings, writeFakeTirion } from "./helpers.mjs";

function nightContext({ repo, sonarMock, tirion, once }) {
  const settings = testSettings({ root: repo.dir, sonarHost: sonarMock.host, fixerCommand: [process.execPath, tirion], push: false });
  settings.once = once;
  const paths = runPaths(repo.dir, "night-test");
  const state = createStateStore(paths.state);
  state.load(
    emptyState({
      runId: "night-test",
      startedAt: new Date().toISOString(),
      deadline: new Date(Date.now() + 3_600_000).toISOString(),
      hours: 1,
      intervalSeconds: 60
    })
  );
  const log = recordingLog();
  return {
    settings,
    paths,
    state,
    log,
    model: resolveModel({ log }),
    sonar: createSonar({ host: sonarMock.host, projectKey: "demo" }),
    git: createGit({ dir: repo.dir })
  };
}

test("a night runs its cycle, writes the morning report and closes the state", async () => {
  const repo = makeTempRepo("night-shift-night-");
  const sonarMock = await startMockSonar({ gate: "ERROR" });
  const tirion = writeFakeTirion(repo.dir);
  try {
    const context = nightContext({ repo, sonarMock, tirion, once: true });
    const result = await runNight({ ...context, shouldStop: () => false });
    assert.equal(result.stopReason, "once");
    assert.equal(existsSync(result.reportPath), true);
    const report = readFileSync(result.reportPath, "utf8");
    assert.match(report, /# Morning report/);
    assert.match(report, /## Fixed/);
    assert.match(report, /quality gate now/);
    assert.equal(context.state.current.finishedAt === null, false);
    assert.match(context.log.lines.join("\n"), /report\s+morning report written to/);
    assert.equal(context.state.current.cycle, 1);
  } finally {
    await sonarMock.close();
    repo.remove();
  }
});

test("a stop signal ends the night after the cycle it is in", async () => {
  const repo = makeTempRepo("night-shift-signal-");
  const sonarMock = await startMockSonar({ gate: "ERROR" });
  const tirion = writeFakeTirion(repo.dir);
  try {
    const context = nightContext({ repo, sonarMock, tirion, once: false });
    let checks = 0;
    const result = await runNight({
      ...context,
      shouldStop: () => {
        checks += 1;
        return checks > 2;
      }
    });
    assert.equal(result.stopReason, "signal");
    assert.equal(context.state.current.stopReason, "signal");
    assert.equal(existsSync(result.reportPath), true);
  } finally {
    await sonarMock.close();
    repo.remove();
  }
});
