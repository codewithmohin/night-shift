/**
 * Which night a start belongs to.
 *
 * `npm run crew` twice must not mean two nights: the second start picks up the night the first one
 * left unfinished, so a restart after a kill continues instead of starting from nothing. A night
 * that already wrote its morning report is finished, and the next start opens a new one.
 *
 * A night whose deadline has already passed is finished too, even if it never wrote its report: it
 * cannot do any work, so continuing it would waste the start.
 */
import { join } from "node:path";
import { readJson, writeJsonAtomic } from "./paths.mjs";

export const CURRENT_NIGHT = "current.json";

/** Whether this night can still work: it is open, and its deadline has not passed. */
export function nightIsOpen(state, now = Date.now()) {
  if (state === undefined || state.finishedAt !== null) return false;
  if (typeof state.deadline !== "string") return true;
  const deadline = Date.parse(state.deadline);
  return Number.isNaN(deadline) === false && deadline > now;
}

/**
 * @param {{root: string, requested?: string, newId: string, now?: () => number}} input
 */
export function pickRunId(input) {
  const { root, requested, newId } = input;
  const now = input.now ?? (() => Date.now());
  if (requested !== undefined) return requested;
  const pointer = readJson(join(root, "runs", CURRENT_NIGHT), undefined);
  if (pointer === undefined || typeof pointer.runId !== "string") return newId;
  const state = readJson(join(root, "runs", pointer.runId, "state.json"), undefined);
  return nightIsOpen(state, now()) ? pointer.runId : newId;
}

/** Remember the night a start is working on, so the next start can pick it up. */
export function rememberNight(root, runId) {
  writeJsonAtomic(join(root, "runs", CURRENT_NIGHT), { runId, at: new Date().toISOString() });
  return runId;
}
