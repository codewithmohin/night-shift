/**
 * The end of the night: push the night's branch, open one pull request into the base branch,
 * read that pull request's quality gate from SonarQube, and merge only when the crew was asked
 * to and the gate is OK. The crew never pushes to the base branch.
 *
 * Everything here is safe to run twice. A process that died after pushing, after opening the
 * pull request or after merging leaves enough behind (the branch, the pull request, the state
 * file) for the next start to pick the same work up instead of making a second one.
 */
import { appendJsonLine } from "./paths.mjs";
import { GitHubError, oneLine } from "./github.mjs";

/** A gate that will not change again tonight: SonarQube has analysed the pull request. */
const SETTLED = ["OK", "ERROR", "WARN"];

function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** The last line of a command's output, for a one-line failure. */
function lastLine(text) {
  const lines = String(text ?? "").trim().split("\n");
  return lines[lines.length - 1] ?? "";
}

function outcomeCounts(state) {
  const attempts = Object.values(state.attempts ?? {});
  const count = (outcomes) => attempts.filter((attempt) => outcomes.includes(attempt.outcome)).length;
  return {
    fixed: count(["fixed"]),
    waiting: count(["unconfirmed", "committed"]),
    lost: count(["failed", "discarded", "reverted", "cancelled"])
  };
}

function fixTable(state) {
  const attempts = Object.values(state.attempts ?? {});
  if (attempts.length === 0) return ["Nothing was attempted tonight."];
  const rows = attempts.map(
    (attempt) =>
      `| \`${attempt.issueKey}\` | ${attempt.rule ?? "?"} | ${attempt.path ?? "?"} | \`${attempt.commit ?? "-"}\` | ${attempt.outcome} |`
  );
  return ["| Issue | Rule | File | Commit | Outcome |", "| --- | --- | --- | --- | --- |", ...rows];
}

/**
 * The pull request body: what the crew did and the commit SHAs. The gate is not written here: the
 * pull request is opened as soon as the first fix is pushed, before SonarQube has analysed it, and
 * the morning report carries the gate it ended on.
 * @param {{state: any, branch: string, baseBranch: string, commits: any[]}} input
 */
export function buildPullRequestBody(input) {
  const { state, branch, baseBranch, commits } = input;
  const counts = outcomeCounts(state);
  const lines = [
    `Night Shift worked on \`${branch}\` overnight and opened this pull request for a person to merge.`,
    `It never pushes to \`${baseBranch}\`, and it merges nothing unless it was started with \`--merge\` and the pull request gate is OK.`,
    "",
    `- Night: \`${state.runId}\``,
    `- Branch: \`${branch}\` into \`${baseBranch}\``,
    "- SonarQube gate: read from this pull request's own analysis, the only analysis SonarQube Cloud makes of a night's branch",
    `- Fixes: ${counts.fixed} confirmed, ${counts.waiting} waiting for SonarQube, ${counts.lost} did not land`,
    "",
    "## Fixes",
    "",
    ...fixTable(state),
    "",
    "## Commits",
    ""
  ];
  if (commits.length === 0) lines.push("- None: the branch has nothing the base branch does not already have.");
  for (const commit of commits) lines.push(`- \`${commit.sha}\` ${commit.subject}`);
  lines.push(
    "",
    "## Before you merge",
    "",
    `- Read the SonarQube pull request analysis: it is the gate for this branch, not the one on \`${baseBranch}\`.`,
    "- The morning report in `runs/` says what each fix did and what was thrown away."
  );
  return lines.join("\n");
}

/** The pull request this branch already has, or a new one. Never a second one for one branch. */
export async function ensurePullRequest(input) {
  const { github, store, log, commits, branch, baseBranch } = input;
  const existing = await github.findPullRequest({ head: branch, base: baseBranch });
  if (existing !== undefined) {
    log.line("pull", `#${existing.number} already exists for ${branch}${existing.merged ? " (merged)" : ""}: ${existing.url}`);
    store.setPullRequest({ number: existing.number, url: existing.url });
    return { number: existing.number, url: existing.url, created: false, merged: existing.merged };
  }
  const title = `Night Shift: ${commits.length} fix(es) from ${store.current.runId}`;
  const body = buildPullRequestBody({ state: store.current, branch, baseBranch, commits });
  try {
    const created = await github.createPullRequest({ head: branch, base: baseBranch, title, body });
    store.setPullRequest({ number: created.number, url: created.url });
    log.line("pull", `opened #${created.number} from ${branch} into ${baseBranch}: ${created.url}`);
    return { number: created.number, url: created.url, created: true, merged: created.merged };
  } catch (error) {
    // A pull request that was opened by a process that died before it could say so: reuse it.
    if (error instanceof GitHubError && error.code === "unprocessable") {
      const raced = await github.findPullRequest({ head: branch, base: baseBranch });
      if (raced !== undefined) {
        store.setPullRequest({ number: raced.number, url: raced.url });
        log.line("pull", `#${raced.number} was already open for ${branch}: ${raced.url}`);
        return { number: raced.number, url: raced.url, created: false, merged: raced.merged };
      }
    }
    throw error;
  }
}

/** Poll the pull request's own analysis until the gate settles, or until the wait runs out. */
export async function waitForPullRequestGate(input) {
  const { sonar, number, settings, log } = input;
  const timeoutSeconds = settings.sonar.prAnalysisTimeoutSeconds ?? settings.sonar.analysisTimeoutSeconds;
  const pollMs = Math.max(50, settings.sonar.pollSeconds * 1000);
  const deadline = Date.now() + timeoutSeconds * 1000;
  log.line("sonar", `pull request #${number}: waiting for its own analysis (up to ${timeoutSeconds}s)`);
  while (Date.now() < deadline) {
    await sleep(pollMs);
    let gate;
    try {
      gate = await sonar.pullRequestGate(number);
    } catch {
      continue;
    }
    if (SETTLED.includes(gate.status)) {
      log.line("sonar", `pull request #${number}: gate ${gate.status}`);
      return { status: gate.status, settled: true, conditions: gate.conditions };
    }
  }
  log.line("sonar", `pull request #${number}: the gate did not settle in ${timeoutSeconds}s`);
  return { status: "UNKNOWN", settled: false, detail: `its analysis did not appear within ${timeoutSeconds}s` };
}

/** Merge, only when the crew was asked to and the pull request gate is OK. */
export async function mergeWhenAllowed(input) {
  const { github, settings, log, number, gate } = input;
  if (settings.merge !== true) {
    return { merged: false, reason: "left open for you: the crew merges only with --merge" };
  }
  if (gate.status !== "OK") {
    return { merged: false, reason: `not merged: the pull request gate is ${gate.status}` };
  }
  const pull = await github.getPullRequest(number);
  if (pull.merged === true) {
    return { merged: true, already: true, sha: pull.mergeCommitSha };
  }
  const result = await github.mergePullRequest(number, { sha: pull.headSha, method: settings.github.mergeMethod });
  log.line("pull", `merged #${number} (${result.sha ?? "no sha"})`);
  return { merged: true, sha: result.sha };
}

/**
 * The whole publishing step. It never throws: a night that cannot open its pull request still
 * ends with a report that says why, and the branch stays pushed.
 *
 * @param {{settings: any, paths: any, log: any, state: any, sonar: any, git: any, github?: any}} input
 */
export async function publishNight(input) {
  const { settings, paths, log, state, sonar, git, github } = input;
  const snapshot = state.current;
  const branch = snapshot.branch ?? undefined;
  const baseBranch = snapshot.baseBranch ?? "main";
  if (settings.push === false) {
    return { status: "skipped", reason: "push is off, so nothing left this machine and there is no pull request" };
  }
  if (branch === undefined) {
    return { status: "skipped", reason: "this night has no branch, so there is nothing to publish" };
  }
  if (github === undefined || github.enabled !== true) {
    return {
      status: "no-token",
      branch,
      baseBranch,
      reason: "no GITHUB_TOKEN in .env, so the crew could not open a pull request"
    };
  }
  const commits = await git.commitsSince(baseBranch);
  if (commits.length === 0) {
    return { status: "empty", branch, baseBranch, reason: `the branch has no commits that ${baseBranch} does not already have` };
  }
  const push = await git.push({ branch });
  if (push.ok === false) {
    const error = `could not push ${branch}: ${lastLine(push.stderr)}`;
    log.line("error", error);
    appendJsonLine(paths.journal, { at: new Date().toISOString(), outcome: "error", note: error });
    return { status: "failed", branch, baseBranch, error };
  }
  // The pull request is usually already open: the cycle opens it the moment the first fix is
  // pushed, because that is the analysis its gate comes from. Opening it here again is a lookup,
  // never a second pull request.
  let opened;
  try {
    opened = await ensurePullRequest({ github, store: state, log, commits, branch, baseBranch });
  } catch (error) {
    const line = oneLine(error);
    log.line("error", line);
    appendJsonLine(paths.journal, { at: new Date().toISOString(), outcome: "error", note: line });
    return { status: "failed", branch, baseBranch, error: line };
  }
  if (opened.merged === true) {
    const reason = "the pull request of this night was already merged";
    return { status: "merged", branch, baseBranch, number: opened.number, url: opened.url, merged: true, reason };
  }
  const gate = await waitForPullRequestGate({ sonar, number: opened.number, settings, log });
  const merge = await mergeWhenAllowed({ github, settings, log, number: opened.number, gate }).catch((error) => ({
    merged: false,
    reason: oneLine(error)
  }));
  if (merge.merged === true) state.setMerged({ sha: merge.sha });
  const pull = {
    status: merge.merged === true ? "merged" : "open",
    branch,
    baseBranch,
    number: opened.number,
    url: opened.url,
    gate: gate.status,
    gateSettled: gate.settled,
    merged: merge.merged === true,
    reason: merge.reason
  };
  appendJsonLine(paths.journal, {
    at: new Date().toISOString(),
    outcome: "pull-request",
    note: `#${pull.number} ${pull.status}, gate ${pull.gate}, ${pull.reason}`
  });
  log.line("pull", `#${pull.number} ${pull.status}, gate ${pull.gate}: ${pull.url}`);
  return pull;
}
