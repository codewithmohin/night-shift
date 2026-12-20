/**
 * The night's durable memory: which cycle we are on, which issues were already tried,
 * and the totals. Written atomically after every change, so a process killed with SIGKILL
 * loses at most the step that was running, never the finished work.
 */
import { readJson, writeJsonAtomic } from "./paths.mjs";

const COUNTED = ["fixed", "failed", "discarded", "reverted", "unconfirmed"];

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
    attempts: {},
    totals: { fixed: 0, failed: 0, discarded: 0, reverted: 0, unconfirmed: 0, idleCycles: 0 }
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
    /** Record one issue's outcome once. A repeat attempt returns the first record. */
    recordAttempt(project, issueKey, outcome, detail = {}) {
      const key = attemptKey(project, issueKey);
      if (state.attempts[key] !== undefined) return state.attempts[key];
      const record = { project, issueKey, outcome, at: new Date().toISOString(), ...detail };
      state.attempts[key] = record;
      if (COUNTED.includes(outcome)) state.totals[outcome] += 1;
      save();
      return record;
    },
    wasAttempted(project, issueKey) {
      return state.attempts[attemptKey(project, issueKey)] !== undefined;
    },
    attemptOf(project, issueKey) {
      return state.attempts[attemptKey(project, issueKey)];
    },
    setCycle(cycle) {
      state.cycle = cycle;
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
