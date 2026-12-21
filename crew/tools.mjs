/**
 * The five tools of a cycle. Each one writes what it did into the cycle's folder before it
 * returns, and reuses that file if the same cycle runs again after a crash: a restart replays
 * a finished step instead of repeating the work.
 *
 *   scan       read SonarQube, drop what is out of scope or already tried
 *   apply_fix  hand the work order to Tirion, the coding agent
 *   verify     run the project's own checks
 *   publish    commit, push, wait for SonarQube, keep or revert
 *   record     write the night's state and journal
 */
import { writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { tool } from "@future-agi/omega-core";
import { parseAnswer, buildWorkOrder } from "./agents.mjs";
import { runCommand } from "./exec.mjs";
import { appendJsonLine, readJson, writeJsonAtomic } from "./paths.mjs";
import { runTirion } from "./tirion.mjs";

const TAIL_LINES = 12;

/** The last lines of a command's output, for the log and the report. */
export function tail(text, lines = TAIL_LINES) {
  return String(text ?? "")
    .trim()
    .split("\n")
    .slice(-lines)
    .join("\n");
}

function inScope(issue, project) {
  if (project.includePaths.length === 0) return true;
  return project.includePaths.some((prefix) => issue.path === prefix || issue.path.startsWith(prefix));
}

/** Where git should look for this project's files, relative to the repository root. */
export function stagePaths(project, root) {
  if (project.dir === root) return project.includePaths.length === 0 ? ["."] : project.includePaths;
  const prefix = relative(root, project.dir);
  return project.includePaths.length === 0 ? [prefix] : project.includePaths.map((path) => join(prefix, path));
}

function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * A run that never reached a verdict: killed, cancelled, timed out, or stopped before Tirion
 * answered. Its outcome is unknown, so the issue is tried again instead of being retired.
 */
function interrupted(run) {
  if (run.timedOut === true) return true;
  if (run.status === "cancelled" || run.status === "incomplete") return true;
  return [130, 137, 143].includes(run.exitCode);
}

/**
 * @param {{settings: any, project: any, cycle: number, cycleDir: string, log: any,
 *          sonar: any, git: any, state: any, runId: string, branch?: string,
 *          now?: () => Date}} ctx
 */
export function createCycleTools(ctx) {
  const { settings, project, cycle, cycleDir, log, sonar, git, state, runId, branch } = ctx;
  const now = ctx.now ?? (() => new Date());
  const file = (name) => join(cycleDir, name);
  const cached = (name) => readJson(file(name), undefined);
  const remember = (name, value) => {
    writeJsonAtomic(file(name), value);
    return value;
  };

  const scan = tool({
    name: "scan",
    description: "Read the project's open SonarQube issues and keep the ones this crew may still fix tonight: the ones it has not retired.",
    inputSchema: { project: "string", cycle: "number" },
    execute: async () => {
      const found = await sonar.listIssues({ pageSize: 100 });
      const scoped = found.issues.filter((issue) => inScope(issue, project));
      const candidates = [];
      const skipped = [];
      const retrying = [];
      for (const issue of scoped) {
        const attempt = state.attemptOf(project.name, issue.key);
        if (state.wasAttempted(project.name, issue.key)) {
          skipped.push({ key: issue.key, why: "already retired tonight", rule: issue.rule, path: issue.path, outcome: attempt?.outcome });
        } else if (candidates.length < 25) {
          candidates.push(issue);
          // An attempt that never reached a result is offered again, and the scan says so.
          if (attempt !== undefined) retrying.push({ key: issue.key, rule: issue.rule, path: issue.path, outcome: attempt.outcome });
        }
      }
      const gate = await sonar
        .gate()
        .then((status) => status)
        .catch((error) => ({ status: "UNKNOWN", error: error.message }));
      const summary = {
        project: project.name,
        cycle,
        scannedAt: now().toISOString(),
        total: found.total,
        inScope: scoped.length,
        candidateCount: candidates.length,
        skipped,
        retrying,
        gate,
        issues: candidates
      };
      log.line("scan", `${project.name}: ${found.total} open, ${scoped.length} in scope, ${candidates.length} to try, gate ${gate.status}`);
      if (retrying.length > 0) {
        log.line("scan", `${project.name}: ${retrying.length} of them were left unfinished earlier tonight, so they are tried again`);
      }
      return remember("scan.json", summary);
    }
  });

  const applyFix = tool({
    name: "apply_fix",
    description: "Run Tirion, the coding agent, on the work order the Fixer agent wrote.",
    inputSchema: { workOrder: "string" },
    execute: async (args) => {
      const replay = cached("apply_fix.json");
      if (replay !== undefined) {
        log.line("fix", `${project.name}: reusing the fix this cycle already made`);
        return { ...replay, replayed: true };
      }
      const decision = parseAnswer(args.workOrder) ?? {};
      const scanResult = cached("scan.json") ?? { issues: [] };
      const issue = scanResult.issues.find((candidate) => candidate.key === decision.issueKey);
      if (issue === undefined) {
        const idle = { applied: false, issueKey: decision.issueKey ?? null, issue: null, reason: "nothing to fix in this cycle", tirionText: "" };
        log.line("fix", `${project.name}: nothing to fix this cycle`);
        return remember("apply_fix.json", idle);
      }
      const workOrder = buildWorkOrder({ issue, plan: decision.plan ?? "", caution: decision.caution ?? "", project: project.name });
      if (workOrder === undefined) {
        const skipped = { applied: false, issueKey: issue.key, issue, reason: `the Fixer skipped it: ${decision.caution ?? "no plan"}`, tirionText: "" };
        log.line("fix", `${project.name}: skipped ${issue.rule} in ${issue.path} (${decision.caution ?? "no plan"})`);
        return remember("apply_fix.json", skipped);
      }
      writeJsonAtomic(file("work-order.json"), { issue, workOrder });
      log.line("fix", `${project.name}: Tirion is working on ${issue.rule} in ${issue.path}:${issue.line ?? 1}`);
      const run = await runTirion({
        command: settings.fixer.command,
        cwd: project.dir,
        prompt: workOrder,
        timeoutSeconds: settings.fixer.timeoutSeconds,
        extraArgs: settings.fixer.extraArgs
      });
      const cancelled = run.ok === false && interrupted(run);
      const result = {
        applied: run.ok,
        issueKey: issue.key,
        issue,
        reason: run.ok
          ? ""
          : cancelled
            ? `Tirion was cancelled before it finished (${run.timedOut === true ? "timed out" : `exit ${run.exitCode}`}), so the issue stays in the queue`
            : `Tirion failed: ${tail(run.stderr, 4)}`,
        tirionText: run.finalText,
        tirion: { status: run.status, exitCode: run.exitCode, durationMs: run.durationMs }
      };
      if (cancelled) {
        // An attempt that never reached a result does not retire the issue: the next cycle takes it
        // again. Its half-finished edit is thrown away first, so the retry starts from the code the
        // cancelled run found, and the record makes the cancelled run visible in the state too.
        const discarded = await git.resetHard();
        if (discarded.ok === false) log.line("fix", `${project.name}: could not undo the cancelled change: ${tail(discarded.stderr, 3)}`);
        state.recordAttempt(project.name, issue.key, "cancelled", {
          rule: issue.rule,
          path: issue.path,
          line: issue.line,
          reason: result.reason
        });
      }
      log.line("fix", `${project.name}: Tirion ${run.ok ? "finished" : cancelled ? "was cancelled" : "failed"} in ${Math.round(run.durationMs / 1000)}s (${run.status})`);
      return remember("apply_fix.json", result);
    }
  });

  const verify = tool({
    name: "verify",
    description: "Run the project's own checks on the change. A change that fails them never gets published.",
    inputSchema: { issueKey: "string", applied: "boolean" },
    execute: async (args) => {
      const replay = cached("verify.json");
      if (replay !== undefined) return { ...replay, replayed: true };
      if (args.applied !== true) {
        const idle = { passed: false, skipped: true, checks: [] };
        return remember("verify.json", idle);
      }
      const [command, ...rest] = project.checkCommand;
      const run = await runCommand({
        command,
        args: rest,
        cwd: project.dir,
        timeoutMs: project.checkTimeoutSeconds * 1000
      });
      const passed = run.code === 0;
      const result = {
        passed,
        skipped: false,
        checks: [
          {
            name: project.checkCommand.join(" "),
            ok: passed,
            code: run.code,
            durationMs: run.durationMs,
            tail: tail(`${run.stdout}\n${run.stderr}`)
          }
        ]
      };
      log.line("check", `${project.name}: ${project.checkCommand.join(" ")} ${passed ? "passed" : `failed (exit ${run.code})`}`);
      return remember("verify.json", result);
    }
  });

  const publish = tool({
    name: "publish",
    description: "Commit a change that passed, push it to the night's branch, wait for SonarQube's analysis of that branch, and keep it only if the issue is gone.",
    inputSchema: { issueKey: "string", applied: "boolean", passed: "boolean" },
    execute: async (args) => {
      const replay = cached("publish.json");
      if (replay !== undefined) return { ...replay, replayed: true };
      if (args.applied !== true) {
        return remember("publish.json", { outcome: "idle", reason: "no change to publish" });
      }
      if (args.passed !== true) {
        const discarded = await git.resetHard();
        log.line("publish", `${project.name}: checks failed, the change is thrown away`);
        return remember("publish.json", { outcome: "discarded", reason: "the checks failed", reverted: discarded.ok });
      }
      const dirty = await git.status();
      if (dirty === "") {
        log.line("publish", `${project.name}: Tirion changed nothing, so there is nothing to commit`);
        return remember("publish.json", { outcome: "no-change", reason: "the working tree is unchanged" });
      }
      const messageFile = file("commit-message.txt");
      writeJsonAtomic(file("change.json"), { diff: await git.diffStat() });
      const message = [
        `crew: fix ${args.issueKey} in ${project.name}`,
        "",
        "Fixed by the Night Shift crew: Triage picked the issue, the Fixer wrote the work order,",
        "Tirion made the change, and the project's own checks passed before it was committed.",
        "",
        `issue: ${args.issueKey}`,
        `night: ${runId}`,
        `cycle: ${cycle}`
      ].join("\n");
      writeFileSync(messageFile, `${message}\n`);
      await git.stage([...stagePaths(project, settings.root), "runs"]);
      const commit = await git.commit(messageFile);
      if (!commit.ok) {
        log.line("publish", `${project.name}: git commit failed: ${tail(commit.stderr, 3)}`);
        return remember("publish.json", { outcome: "failed", reason: `git commit failed: ${tail(commit.stderr, 3)}` });
      }
      if (settings.push === false) {
        log.line("publish", `${project.name}: committed ${commit.sha} locally (push is off)`);
        return remember("publish.json", { outcome: "committed", commit: commit.sha, reason: "push is off, SonarQube cannot confirm it yet" });
      }
      const pushedAt = now().toISOString();
      const push = await git.push({ branch });
      if (!push.ok) {
        log.line("publish", `${project.name}: git push failed: ${tail(push.stderr, 3)}`);
        return remember("publish.json", {
          outcome: "committed",
          commit: commit.sha,
          reason: `push failed: ${tail(push.stderr, 3)}`
        });
      }
      log.line("publish", `${project.name}: pushed ${commit.sha} to ${branch ?? "the current branch"}, waiting for SonarQube to analyse it`);
      const confirmation = await waitForSonar({ sonar, issueKey: args.issueKey, pushedAt, settings, log, project, branch });
      if (confirmation.confirmed === false) {
        const reverted = await git.revertHead();
        if (reverted.ok) await git.push({ branch });
        log.line("publish", `${project.name}: SonarQube still reports the issue, the change is reverted`);
        return remember("publish.json", {
          outcome: "reverted",
          commit: commit.sha,
          reason: "SonarQube still reports the issue after the analysis",
          sonar: confirmation
        });
      }
      const outcome = confirmation.confirmed === true ? "fixed" : "unconfirmed";
      log.line("publish", `${project.name}: ${outcome} ${commit.sha} (${confirmation.detail})`);
      return remember("publish.json", { outcome, commit: commit.sha, sonar: confirmation, reason: confirmation.detail });
    }
  });

  const record = tool({
    name: "record",
    description: "Write what the cycle did into the night's state and journal.",
    inputSchema: { note: "string", outcome: "string", issueKey: "string", applied: "boolean" },
    execute: async (args) => {
      const replay = cached("record.json");
      if (replay !== undefined) return { ...replay, replayed: true };
      const fix = cached("apply_fix.json") ?? {};
      const outcome = args.outcome ?? "unknown";
      const issueKey = args.issueKey ?? fix.issueKey ?? null;
      const note = typeof args.note === "string" ? args.note.trim() : "";
      if (issueKey === null || fix.applied !== true) {
        state.countIdle();
      } else if (["fixed", "unconfirmed", "discarded", "reverted", "failed", "committed", "no-change"].includes(outcome)) {
        const recorded = outcome === "committed" || outcome === "no-change" ? "unconfirmed" : outcome;
        state.recordAttempt(project.name, issueKey, recorded, {
          rule: fix.issue?.rule,
          path: fix.issue?.path,
          line: fix.issue?.line,
          commit: cached("publish.json")?.commit,
          reason: cached("publish.json")?.reason,
          note
        });
      }
      const line = {
        at: now().toISOString(),
        cycle,
        project: project.name,
        issueKey,
        rule: fix.issue?.rule,
        path: fix.issue?.path,
        outcome,
        note,
        commit: cached("publish.json")?.commit
      };
      appendJsonLine(join(ctx.paths.dir, "cycles.jsonl"), line);
      log.line("cycle", `${project.name}: cycle ${cycle} done (${outcome})`);
      const totals = state.current.totals;
      return remember("record.json", { cycle, project: project.name, outcome, issueKey, note, totals });
    }
  });

  return [scan, applyFix, verify, publish, record];
}

/**
 * Poll SonarQube until an analysis of the branch newer than the push exists, then ask whether the
 * issue is gone from that branch. The base branch is never analysed for this: nothing is pushed there.
 */
export async function waitForSonar({ sonar, issueKey, pushedAt, settings, log, project, branch }) {
  const deadline = Date.parse(pushedAt) + settings.sonar.analysisTimeoutSeconds * 1000;
  const pollMs = settings.sonar.pollSeconds * 1000;
  let analysed = false;
  while (Date.now() < deadline) {
    await sleep(pollMs);
    let newest;
    try {
      newest = await sonar.lastAnalysis({ branch });
    } catch (error) {
      log.line("sonar", `${project.name}: ${error.message}`);
      continue;
    }
    if (newest === undefined) continue;
    if (Date.parse(newest.date) > Date.parse(pushedAt)) {
      analysed = true;
      break;
    }
  }
  if (!analysed) {
    return { confirmed: null, detail: `no new analysis of ${branch ?? "the branch"} within ${settings.sonar.analysisTimeoutSeconds}s` };
  }
  try {
    const open = await sonar.isIssueOpen(issueKey, { branch });
    const gate = await sonar.gate({ branch });
    if (open === false) return { confirmed: true, detail: `issue gone, gate ${gate.status}`, gate: gate.status };
    if (open === true) return { confirmed: false, detail: "the issue is still open", gate: gate.status };
    return { confirmed: null, detail: "SonarQube no longer knows this issue key", gate: gate.status };
  } catch (error) {
    return { confirmed: null, detail: `could not read SonarQube: ${error.message}` };
  }
}
