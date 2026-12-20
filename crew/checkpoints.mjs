/**
 * The checkpoint saver: every checkpoint Omega takes is written to disk before the next
 * superstep starts, so a killed process resumes from the step it died in.
 * A temporary file is renamed over the old one, so a kill mid-write keeps the previous
 * checkpoint intact.
 */
import { renameSync, writeFileSync } from "node:fs";
import { appendJsonLine, readJson } from "./paths.mjs";

/**
 * @param {{filePath: string, historyPath: string, log?: any, cycle: number, project: string}} options
 */
export function createCheckpointSaver(options) {
  const { filePath, historyPath, log, cycle, project } = options;
  return (event) => {
    if (event.kind !== "workflow.checkpointed") return;
    const checkpoint = event.checkpoint;
    const saved = {
      cycle,
      project,
      savedAt: new Date().toISOString(),
      input: checkpoint.state?.input ?? {},
      checkpoint
    };
    writeFileSync(`${filePath}.tmp`, `${JSON.stringify(saved)}\n`);
    renameSync(`${filePath}.tmp`, filePath);
    appendJsonLine(historyPath, {
      at: saved.savedAt,
      cycle,
      project,
      phase: checkpoint.phase,
      superstep: checkpoint.superstep,
      next: checkpoint.nextNodeIds
    });
    if (log) {
      log.line("checkpoint", `${project}: cycle ${cycle} saved after superstep ${checkpoint.superstep}, next ${(checkpoint.nextNodeIds ?? []).join(", ") || "end"}`);
    }
  };
}

/** The saved checkpoint of a cycle, or undefined when there is none. */
export function loadCheckpoint(filePath) {
  return readJson(filePath, undefined);
}
