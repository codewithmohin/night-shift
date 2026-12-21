/**
 * The night's durable memory: which cycle we are on, which issues are retired, and the totals.
 * Written atomically after every change, so a process killed with SIGKILL loses at most the step
 * that was running, never the finished work.
 *
 * An issue is retired only by a definite outcome: the crew fixed it, or it made a change and the
 * change was rejected. Everything else - a run that was cancelled, one that timed out, an answer
 * SonarQube never gave - leaves the issue in the queue, so the next cycle tries it again instead of
 * sitting idle next to an issue it could still fix.
 */
import { readJson, writeJsonAtomic } from "./paths.mjs";

const COUNTED = ["fixed", "failed", "discarded", "reverted", "unconfirmed", "cancelled"];

/** The outcomes that end an issue's night: fixed, or a fix that was made and then rejected. */
export const RETIRING_OUTCOMES = ["fixed", "discarded", "reverted"];

/** Whether this outcome means the crew is done with the issue. */
export function retires(outcome) {
  return RETIRING_OUTCOMES.includes(outcome);
}

/** A record from an older night has no `retired` flag: judge it by the outcome it holds. */
function isRetired(record) {
  return record.retired ?? retires(record.outcome);
}

export function emptyState({ runId, startedAt, deadline, hours, intervalSeconds }) {
  return {
    runId,
    startedAt,
    deadline,
    hours,
    intervalSeconds,
    cycle: 0,
    finishedAt: null,
    stopReason: null,
    branch: null,
    baseBranch: null,
    pullRequest: null,
    merged: null,
    attempts: {},
    totals: { fixed: 0, failed: 0, discarded: 0, reverted: 0, unconfirmed: 0, cancelled: 0, idleCycles: 0 }
  };
}

export function attemptKey(project, issueKey) {
  return `${project}::${issueKey}`;
}

export function createStateStore(filePath) {
  let state = readJson(filePath, undefined);
  const save = () => {
    writeJsonAtomic(filePath, state);
    return state;
  };
  return {
    get current() {
      return state;
    },
    /** Start a night: replace whatever was on disk. */
    load(fresh) {
      state = fresh;
      return save();
    },
    /** Re-read the file (a second process may have written it). */
    reload() {
      state = readJson(filePath, state);
      return state;
    },
    save,
    /**
     * Record one issue's outcome. A retired issue keeps its first record and a later attempt
     * changes nothing; an unfinished one is replaced by the retry, so the state and the report
     * always show what really happened to the issue last.
     */
    recordAttempt(project, issueKey, outcome, detail = {}) {
      const key = attemptKey(project, issueKey);
      const previous = state.attempts[key];
      if (previous !== undefined && isRetired(previous)) return previous;
      if (previous !== undefined && COUNTED.includes(previous.outcome) && state.totals[previous.outcome] > 0) {
        state.totals[previous.outcome] -= 1;
      }
      const at = new Date().toISOString();
      const record = {
        project,
        issueKey,
        outcome,
        retired: retires(outcome),
        tries: (previous?.tries ?? 0) + 1,
        firstAt: previous?.firstAt ?? at,
        at,
        ...detail
      };
      state.attempts[key] = record;
      if (COUNTED.includes(outcome)) state.totals[outcome] += 1;
      save();
      return record;
    },
    /** True only when the crew is done with this issue: fixed, or its fix was rejected. */
    wasAttempted(project, issueKey) {
      const record = state.attempts[attemptKey(project, issueKey)];
      return record !== undefined && isRetired(record);
    },
    /** The record of one issue, retired or not. */
    attemptOf(project, issueKey) {
      return state.attempts[attemptKey(project, issueKey)];
    },
    setCycle(cycle) {
      state.cycle = cycle;
      return save();
    },
    /** The one branch this night commits to, and the branch its pull request goes into. */
    setBranch({ branch, baseBranch }) {
      state.branch = branch;
      state.baseBranch = baseBranch;
      return save();
    },
    /** The pull request of this night, so a restart finds the same one instead of opening another. */
    setPullRequest({ number, url }) {
      state.pullRequest = { number, url, at: new Date().toISOString() };
      return save();
    },
    setMerged({ sha }) {
      state.merged = { sha: sha ?? null, at: new Date().toISOString() };
      return save();
    },
    countIdle() {
      state.totals.idleCycles += 1;
      return save();
    },
    finish(stopReason) {
      state.finishedAt = new Date().toISOString();
      state.stopReason = stopReason;
      return save();
    }
  };
}
