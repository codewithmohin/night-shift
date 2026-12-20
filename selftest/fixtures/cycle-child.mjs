/**
 * Runs one cycle in its own process, so a test can kill it with SIGKILL in the middle of a fix
 * and then check that the next process continues instead of starting over.
 *
 *   node selftest/fixtures/cycle-child.mjs <repoDir> <sonarHost> <fakeTirion> <cycle>
 */
import { runCycle } from "../../crew/cycle.mjs";
import { createGit } from "../../crew/gitops.mjs";
import { resolveModel } from "../../crew/model.mjs";
import { runPaths } from "../../crew/paths.mjs";
import { createSonar } from "../../crew/sonar.mjs";
import { createStateStore, emptyState } from "../../crew/state.mjs";
import { testSettings } from "../helpers.mjs";

const [repoDir, sonarHost, fakeTirion, cycleText] = process.argv.slice(2);
const cycle = Number(cycleText ?? "1");
const log = { filePath: undefined, line() {}, plain() {}, blank() {} };
const settings = testSettings({ root: repoDir, sonarHost, fixerCommand: [process.execPath, fakeTirion], push: false });
const paths = runPaths(repoDir, "resume-night");
const state = createStateStore(paths.state);
if (state.current === undefined) {
  state.load(
    emptyState({
      runId: "resume-night",
      startedAt: new Date().toISOString(),
      deadline: new Date(Date.now() + 3_600_000).toISOString(),
      hours: 1,
      intervalSeconds: 60
    })
  );
}
const result = await runCycle({
  settings,
  project: settings.projects[0],
  cycle,
  paths,
  log,
  state,
  model: resolveModel({ log }),
  sonar: createSonar({ host: sonarHost, projectKey: "demo" }),
  git: createGit({ dir: repoDir })
});
process.stdout.write(`${JSON.stringify({ status: result.status })}\n`);
