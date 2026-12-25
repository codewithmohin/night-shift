/**
 * The night itself: cycles until the deadline, then a morning report. One broken cycle does not
 * end the night; one stop signal does, and it stops cleanly.
 */
import { runCycle } from "./cycle.mjs";
import { publishNight } from "./publish.mjs";
import { buildReport, writeReport } from "./report.mjs";
import { appendJsonLine } from "./paths.mjs";

function sleepUntil(timestamp, shouldStop) {
  return new Promise((resolve) => {
    const wait = Math.max(0, timestamp - Date.now());
    const timer = setTimeout(resolve, wait);
    const check = setInterval(() => {
      if (shouldStop()) {
        clearTimeout(timer);
        clearInterval(check);
        resolve();
      }
    }, 500);
    setTimeout(() => clearInterval(check), wait + 1000);
  });
}

/**
 * @param {{settings: any, paths: any, log: any, state: any, model: any, sonar: any, git: any,
 *          github?: any, shouldStop: () => boolean}} input
 */
export async function runNight(input) {
  const { settings, paths, log, state, model, sonar, git, github, shouldStop } = input;
  const deadline = Date.parse(state.current.deadline);
  let stopReason = "deadline";
  let cycle = state.current.cycle;

  while (shouldStop() === false && Date.now() < deadline) {
    cycle += 1;
    state.setCycle(cycle);
    for (const project of settings.projects) {
      if (shouldStop() || Date.now() >= deadline) break;
      try {
        const result = await runCycle({ settings, project, cycle, paths, log, state, model, sonar, git, github });
        if (result.status !== "succeeded") {
          log.line("cycle", `${project.name}: cycle ${cycle} ended ${result.status}`);
        }
      } catch (error) {
        log.line("error", `${project.name}: cycle ${cycle} failed: ${error.message}`);
        appendJsonLine(paths.journal, { at: new Date().toISOString(), cycle, project: project.name, outcome: "error", note: error.message });
      }
    }
    if (settings.once) {
      stopReason = "once";
      break;
    }
    if (shouldStop()) break;
    const nextAt = Math.min(Date.now() + settings.intervalSeconds * 1000, deadline);
    if (nextAt > Date.now()) {
      log.line("wait", `next cycle at ${new Date(nextAt).toLocaleTimeString()} (${Math.round((nextAt - Date.now()) / 1000)}s)`);
      await sleepUntil(nextAt, shouldStop);
    }
  }
  if (shouldStop() && stopReason !== "once") stopReason = "signal";

  const gate = await sonar
    .gate()
    .then((status) => status)
    .catch((error) => ({ status: "UNKNOWN", error: error.message }));
  // The branch is pushed, one pull request is opened, its own gate is read, and the crew merges it
  // only when it was started with --merge and that gate is OK. Nothing is ever pushed to the base.
  const pull = await publishNight({ settings, paths, log, state, sonar, git, github });
  state.finish(stopReason);
  const reportPath = writeReport({ state: state.current, paths, gate, settings, pull });
  log.line("report", `morning report written to ${reportPath}`);
  log.plain(buildReport({ state: state.current, paths, gate, settings, pull }));
  return { stopReason, reportPath, pull };
}
