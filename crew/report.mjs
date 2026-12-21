/**
 * The morning report: what got fixed, what failed, what needs a person, and how long it ran.
 * Plain markdown, honest about the parts that did not work.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readJson, readJsonLines, writeJsonAtomic } from "./paths.mjs";

const OUTCOME_WORDS = {
  fixed: "fixed and confirmed by SonarQube",
  unconfirmed: "committed, waiting for SonarQube",
  committed: "committed locally, not pushed",
  discarded: "thrown away: the checks failed",
  reverted: "reverted: SonarQube still reported it",
  failed: "failed",
  cancelled: "cancelled before it finished: the next cycle tries it again"
};

function durationText(from, to) {
  const ms = Math.max(0, Date.parse(to) - Date.parse(from));
  const minutes = Math.round(ms / 60_000);
  const hours = Math.floor(minutes / 60);
  return hours === 0 ? `${minutes}m` : `${hours}h ${minutes % 60}m`;
}

/** The night's attempts, split by what happened to them. */
export function fixedAndFailed(state) {
  const attempts = Object.values(state.attempts ?? {});
  return {
    fixed: attempts.filter((attempt) => attempt.outcome === "fixed"),
    pending: attempts.filter((attempt) => ["unconfirmed", "committed"].includes(attempt.outcome)),
    lost: attempts.filter((attempt) => ["failed", "discarded", "reverted", "cancelled"].includes(attempt.outcome))
  };
}

/** The pull request section: the branch, the number and URL, its own gate, and what was decided. */
function pullSection(pull) {
  const lines = ["## Pull request", ""];
  if (pull.branch !== undefined && pull.number === undefined) {
    lines.push(`- Branch \`${pull.branch}\` pushed, based on \`${pull.baseBranch ?? "main"}\``);
  } else if (pull.branch !== undefined) {
    const where = pull.status === "merged" ? "merged into" : "open against";
    lines.push(`- Branch \`${pull.branch}\`, ${where} \`${pull.baseBranch ?? "main"}\``);
  }
  if (pull.number !== undefined) lines.push(`- Pull request #${pull.number}: ${pull.url}`);
  if (pull.gate !== undefined) {
    const waited = pull.gateSettled === false ? " (its analysis did not finish in time)" : "";
    lines.push(`- SonarQube pull request gate: **${pull.gate}**${waited}`);
  }
  if (pull.status === "failed" || pull.status === "no-token") lines.push("- No pull request was opened.");
  // The reason a pull request is missing is spelled out once, under "Needs you", where it is read.
  const explains = pull.status === "open" || pull.status === "empty" || pull.status === "skipped";
  if (explains && pull.error !== undefined) lines.push(`- ${pull.error}`);
  if (explains && pull.reason !== undefined) lines.push(`- ${pull.reason}`);
  lines.push("");
  return lines;
}

/** What a person still has to do about the pull request, in the report's own words. */
function pullNeeds(pull, needs) {
  if (pull?.status === "open") {
    needs.push(`Merge pull request #${pull.number} when you are happy with it: ${pull.url}`);
    if (pull.gate !== "OK") {
      needs.push(`The pull request gate is ${pull.gate}, so nothing was merged: look at the new issues on the pull request first.`);
    }
  }
  if (pull?.status === "failed") {
    needs.push(`No pull request is open: ${pull.error ?? pull.reason}. The branch is pushed, so you can open it yourself.`);
  }
  if (pull?.status === "no-token") {
    needs.push(`No pull request was opened: ${pull.reason}. The branch is pushed, so you can open it yourself.`);
  }
  if (pull?.status === "empty") needs.push("Nothing was fixed tonight, so there is no pull request to merge.");
}

/**
 * @param {{state: any, paths: any, gate: any, settings: any, journal?: any[], pull?: any}} input
 */
export function buildReport(input) {
  const { state, paths, gate, settings, pull } = input;
  const journal = input.journal ?? readJsonLines(paths.journal);
  const { fixed, pending, lost } = fixedAndFailed(state);
  const end = state.finishedAt ?? new Date().toISOString();
  const lines = [];
  lines.push(`# Morning report: night ${state.runId}`, "");
  lines.push(
    `Ran from ${state.startedAt} to ${end} (${durationText(state.startedAt, end)}), ` +
      `${state.cycle} cycles, ${settings?.projects?.length ?? 1} project(s), stop reason: ${state.stopReason ?? "running"}.`,
    ""
  );
  lines.push(`SonarQube quality gate now: **${gate?.status ?? "UNKNOWN"}** (the base branch, where the crew never pushes)`, "");
  if (pull !== undefined) lines.push(...pullSection(pull));
  lines.push("## Fixed", "");
  if (fixed.length === 0) lines.push("Nothing was confirmed fixed tonight.", "");
  for (const attempt of fixed) {
    const commit = attempt.commit ? ` (commit ${attempt.commit})` : "";
    lines.push(`- \`${attempt.rule ?? "issue"}\` in \`${attempt.path ?? "?"}\`${commit}: ${attempt.note ?? ""}`);
  }
  if (fixed.length > 0) lines.push("");
  if (pending.length > 0) {
    lines.push("## Committed, not confirmed", "");
    lines.push("These changes passed the project's checks and are on the night's branch, but the pull request analysis has not confirmed them yet.", "");
    for (const attempt of pending) {
      lines.push(`- \`${attempt.rule ?? "issue"}\` in \`${attempt.path ?? "?"}\`: ${attempt.reason ?? ""}`);
    }
    lines.push("");
  }
  lines.push("## Did not land", "");
  if (lost.length === 0) lines.push("Nothing failed.", "");
  for (const attempt of lost) {
    const why = attempt.reason ? ` (${attempt.reason})` : "";
    lines.push(`- \`${attempt.rule ?? "issue"}\` in \`${attempt.path ?? "?"}\`: ${OUTCOME_WORDS[attempt.outcome] ?? attempt.outcome}${why}`);
  }
  lines.push("");
  lines.push("## Needs you", "");
  const needs = [];
  if ((gate?.status ?? "UNKNOWN") !== "OK" && pending.length === 0) {
    needs.push(`The quality gate on the base branch is ${gate?.status ?? "unknown"}: open the project and look at the new issues.`);
  }
  if (pending.length > 0) needs.push(`Check the pull request's analysis for the ${pending.length} fix(es) SonarQube has not confirmed yet.`);
  if (lost.length > 0) needs.push(`${lost.length} issue(s) need a person: see "Did not land".`);
  pullNeeds(pull, needs);
  if (needs.length === 0) needs.push("Nothing. The gate is green.");
  for (const need of needs) lines.push(`- ${need}`);
  lines.push("");
  lines.push("## The night", "");
  lines.push(
    `- ${state.totals.fixed} fixed, ${state.totals.unconfirmed} unconfirmed, ${state.totals.discarded} discarded, ` +
      `${state.totals.reverted} reverted, ${state.totals.failed} failed, ${state.totals.cancelled ?? 0} cancelled, ` +
      `${state.totals.idleCycles} idle cycles.`
  );
  lines.push(`- Log: \`${paths.log}\``);
  lines.push(`- Every cycle: \`${paths.journal}\``);
  lines.push(`- Checkpoints: \`${paths.checkpoints}\``);
  const errors = journal.filter((line) => line.outcome === "error");
  if (errors.length > 0) {
    lines.push("");
    lines.push("### What went wrong", "");
    for (const error of errors.slice(-10)) lines.push(`- ${error.at} ${error.project}: ${error.note}`);
  }
  lines.push("");
  return lines.join("\n");
}

/** Write the report beside the log and point `runs/latest.json` at it. */
export function writeReport(input) {
  const { state, paths, gate } = input;
  const markdown = buildReport(input);
  writeJsonAtomic(paths.report.replace(/\.md$/, ".json"), { at: new Date().toISOString(), gate });
  writeFileSync(paths.report, markdown);
  writeJsonAtomic(paths.latest, { runId: state.runId, report: paths.report, log: paths.log });
  return paths.report;
}

/**
 * The report file of one night. The run id is matched against the directories that really exist,
 * so a value from the command line can never name a path outside runs/.
 */
function reportFileOf(root, runId) {
  const runsDir = join(root, "runs");
  if (!existsSync(runsDir)) return undefined;
  const known = readdirSync(runsDir, { withFileTypes: true }).filter(
    (entry) => entry.isDirectory() && entry.name === runId
  );
  return known.length === 0 ? undefined : join(runsDir, known[0].name, "morning-report.md");
}

/** `npm run report`: print the newest report, or the one from a named night. */
export function latestReport(root, runId) {
  if (runId !== undefined) {
    const file = reportFileOf(root, runId);
    return file !== undefined && existsSync(file) ? readFileSync(file, "utf8") : undefined;
  }
  const latest = readJson(`${root}/runs/latest.json`, undefined);
  if (latest !== undefined && existsSync(latest.report)) return readFileSync(latest.report, "utf8");
  return undefined;
}

// `npm run report`: print the newest morning report.
if (process.argv[1] === new URL(import.meta.url).pathname) {
  const root = process.cwd();
  const runId = process.argv[2];
  const report = latestReport(root, runId);
  if (report === undefined) {
    process.stderr.write("no morning report yet: run the crew first, or pass a run id from runs/\n");
    process.exitCode = 1;
  } else {
    process.stdout.write(report);
  }
}
