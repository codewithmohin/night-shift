/**
 * Which night a start belongs to.
 *
 * `npm run crew` twice must not mean two nights: the second start picks up the night the first one
 * left unfinished, so a restart after a kill continues instead of starting from nothing. A night
 * that already wrote its morning report is finished, and the next start opens a new one.
 */
import { join } from "node:path";
import { readJson, writeJsonAtomic } from "./paths.mjs";

export const CURRENT_NIGHT = "current.json";

/**
 * @param {{root: string, requested?: string, newId: string}} input
 */
export function pickRunId(input) {
  const { root, requested, newId } = input;
  if (requested !== undefined) return requested;
  const pointer = readJson(join(root, "runs", CURRENT_NIGHT), undefined);
  if (pointer === undefined || typeof pointer.runId !== "string") return newId;
  const state = readJson(join(root, "runs", pointer.runId, "state.json"), undefined);
  if (state !== undefined && state.finishedAt === null) return pointer.runId;
  return newId;
}

/** Remember the night a start is working on, so the next start can pick it up. */
export function rememberNight(root, runId) {
  writeJsonAtomic(join(root, "runs", CURRENT_NIGHT), { runId, at: new Date().toISOString() });
  return runId;
}
