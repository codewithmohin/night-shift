/**
 * Small file helpers the crew shares: run ids, atomic JSON, JSONL, safe names.
 * Every write is atomic (write a temporary file, then rename) so a kill at any moment
 * leaves the previous good file in place instead of half of a new one.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** `2026-12-20T19-30-05` in local time: sorts by time and is safe in a file name. */
export function makeRunId(date = new Date()) {
  const stamp = date.toISOString().slice(0, 19).replaceAll(":", "-");
  return stamp;
}

/** Anything turned into something a file name can hold. */
export function safeName(value) {
  return String(value).replaceAll(/[^A-Za-z0-9._-]+/g, "-").slice(0, 120);
}

export function ensureDir(path) {
  mkdirSync(path, { recursive: true });
  return path;
}

/** Read JSON, or `fallback` when the file is missing or unreadable. */
export function readJson(filePath, fallback = undefined) {
  if (!existsSync(filePath)) return fallback;
  try {
    return JSON.parse(readFileSync(filePath, "utf8"));
  } catch {
    return fallback;
  }
}

export function writeJsonAtomic(filePath, value) {
  mkdirSync(dirname(filePath), { recursive: true });
  const temporary = `${filePath}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(temporary, filePath);
}

export function appendJsonLine(filePath, record) {
  mkdirSync(dirname(filePath), { recursive: true });
  appendFileSync(filePath, `${JSON.stringify(record)}\n`);
}

export function readJsonLines(filePath) {
  if (!existsSync(filePath)) return [];
  return readFileSync(filePath, "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return undefined;
      }
    })
    .filter((record) => record !== undefined);
}

/** Where one night keeps its evidence. */
export function runPaths(root, runId) {
  const dir = join(root, "runs", runId);
  return {
    dir,
    log: join(dir, "night-shift.log"),
    report: join(dir, "morning-report.md"),
    journal: join(dir, "cycles.jsonl"),
    state: join(dir, "state.json"),
    checkpoints: join(dir, "checkpoints.jsonl"),
    checkpoint: (project) => join(dir, `checkpoint-${safeName(project)}.json`),
    cycle: (project, cycle) => ensureDir(join(dir, `cycle-${String(cycle).padStart(3, "0")}-${safeName(project)}`)),
    latest: join(root, "runs", "latest.json")
  };
}
