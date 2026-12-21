#!/usr/bin/env node
/**
 * `npm run crew -- --hours 6 --interval 600`
 *
 * Starts a night, or picks up the night a killed process left behind. Everything the crew learns
 * goes to runs/<run id>/, so a restart continues instead of starting over.
 */
import { mkdirSync } from "node:fs";
import { baseBranchFor, branchFor } from "./branch.mjs";
import { createGit } from "./gitops.mjs";
import { createGitHub, repoFromRemote } from "./github.mjs";
import { createLog } from "./log.mjs";
import { resolveModel } from "./model.mjs";
import { runNight } from "./night.mjs";
import { makeRunId, runPaths, writeJsonAtomic } from "./paths.mjs";
import { pickRunId, rememberNight } from "./night-id.mjs";
import { HELP, SettingsError, resolveSettings } from "./settings.mjs";
import { createSonar } from "./sonar.mjs";
import { createStateStore, emptyState } from "./state.mjs";
import { tirionVersion } from "./tirion.mjs";

function stopSignals() {
  let stopping = false;
  const onSignal = (name) => {
    if (stopping) return;
    stopping = true;
    process.stderr.write(`\n${name}: finishing this step, then writing the report.\n`);
  };
  process.on("SIGINT", () => onSignal("SIGINT"));
  process.on("SIGTERM", () => onSignal("SIGTERM"));
  return { shouldStop: () => stopping };
}

async function main() {
  const root = process.cwd();
  let settings;
  try {
    settings = resolveSettings({ argv: process.argv.slice(2), env: process.env, root });
  } catch (error) {
    if (error instanceof SettingsError) {
      process.stderr.write(`${error.message}\n`);
      process.exitCode = 2;
      return;
    }
    throw error;
  }
  if (settings.help === true) {
    process.stdout.write(HELP);
    return;
  }

  const runId = pickRunId({ root, requested: settings.runId, newId: makeRunId() });
  const paths = runPaths(root, runId);
  rememberNight(root, runId);
  mkdirSync(paths.dir, { recursive: true });
  const log = createLog({ filePath: paths.log, quiet: settings.quiet });
  log.plain(`Night Shift ${runId}: ${settings.projects.map((project) => project.name).join(", ")}`);
  log.line("start", `${settings.hours}h, a cycle every ${settings.intervalSeconds}s, push ${settings.push ? "on" : "off"}`);

  const state = createStateStore(paths.state);
  const previous = state.current;
  if (previous === undefined || previous.finishedAt !== null) {
    const startedAt = new Date().toISOString();
    const deadline = new Date(Date.now() + settings.hours * 3600 * 1000).toISOString();
    state.load(emptyState({ runId, startedAt, deadline, hours: settings.hours, intervalSeconds: settings.intervalSeconds }));
    log.line("start", `this night ends at ${deadline}`);
  } else {
    log.line("resume", `night ${previous.runId} was still open: continuing at cycle ${previous.cycle}, deadline ${previous.deadline}`);
  }
  writeJsonAtomic(paths.latest, { runId, report: paths.report, log: paths.log });

  const git = createGit({ dir: root, env: { GIT_TERMINAL_PROMPT: "0" } });
  if ((await git.isRepo()) === false) {
    log.line("error", `${root} is not a git repository, and the crew commits every fix it keeps`);
    log.line("error", "run `git init` here, or start the crew inside the repository it should work on");
    state.finish("preflight");
    process.exitCode = 2;
    return;
  }
  if (settings.allowDirty === false && (await git.isCleanExcept(["runs", ".omega"])) === false) {
    log.line("error", "the git tree has uncommitted changes; commit or stash them, or pass --allow-dirty");
    state.finish("preflight");
    process.exitCode = 2;
    return;
  }

  const tirion = await tirionVersion(settings.fixer.command);
  if (tirion.ok === false) {
    log.line("error", `Tirion did not answer \`${settings.fixer.command.join(" ")} --version\`: ${tirion.version || `exit ${tirion.code}`}`);
    log.line("error", "install Tirion from https://tirioncode.com, or set TIRION_BIN to its path");
    state.finish("preflight");
    process.exitCode = 2;
    return;
  }
  log.line("start", `Tirion ${tirion.version}`);

  const sonar = createSonar({
    host: settings.sonar.host,
    token: settings.sonar.token,
    projectKey: settings.sonar.projectKey
  });
  const gate = await sonar.gate().catch((error) => ({ status: "UNKNOWN", error: error.message }));
  log.line("start", `SonarQube ${sonar.host} project ${sonar.projectKey}: gate ${gate.status}${gate.error ? ` (${gate.error})` : ""}`);
  if (gate.status === "UNKNOWN") {
    log.line("error", "cannot read the quality gate; check SONAR_TOKEN and SONAR_PROJECT_KEY in .env");
    state.finish("preflight");
    process.exitCode = 2;
    return;
  }

  // One branch for the whole night. Every fix commit goes here, and the base branch is never
  // pushed to: a restart finds the branch the state already saved and continues on it.
  const branch = branchFor(state.current, runId);
  // The base branch is the one the night saved, then the one the config names if it exists here,
  // then the branch this start is on. A name that is not a branch in this repository is ignored,
  // so a stale config entry cannot make the crew compare its work against nothing.
  const configuredBase = settings.github.baseBranch;
  const knownBase = configuredBase !== undefined && (await git.branchExists(configuredBase)) ? configuredBase : undefined;
  const baseBranch = baseBranchFor(await git.currentBranch(), state.current.baseBranch ?? knownBase);
  const onBranch = await git.ensureBranch(branch);
  if (onBranch.ok === false) {
    log.line("error", `could not check out the night's branch ${branch}: ${onBranch.stderr.trim().split("\n")[0]}`);
    state.finish("preflight");
    process.exitCode = 2;
    return;
  }
  state.setBranch({ branch, baseBranch });
  log.line("branch", `${branch} from ${baseBranch}: every fix is committed here, never to ${baseBranch}`);

  const repoName = settings.github.repo ?? repoFromRemote(await git.remoteUrl());
  const github = createGitHub({ token: settings.github.token, repo: repoName, apiBase: settings.github.apiBase });
  if (github.enabled === false) {
    log.line("branch", "no GITHUB_TOKEN: the branch is pushed, but no pull request can be opened at the end of the night");
  } else {
    log.line("branch", `pull requests for ${repoName}, ${settings.merge ? "merged when the gate is OK" : "left open for you to merge"}`);
  }

  const model = resolveModel({ spec: settings.modelSpec, log });
  const { shouldStop } = stopSignals();
  const result = await runNight({ settings, paths, log, state, model, sonar, git, github, shouldStop });
  if (result.pull?.url !== undefined) {
    log.line("done", `pull request #${result.pull.number} ${result.pull.status}: ${result.pull.url}`);
  } else if (result.pull?.reason !== undefined) {
    log.line("done", `no pull request: ${result.pull.reason}`);
  }
  log.line("done", `night ${runId} finished: ${result.stopReason}; report ${result.reportPath}`);
}

await main();
