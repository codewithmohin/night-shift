/**
 * One cycle of one project: build the crew, run the workflow, or resume the cycle that a killed
 * process left open. The resume path never re-scans and never repeats a finished step.
 */
import { AgentWorkflowRunner, OmegaRuntime, ProviderRegistry, ToolRegistry } from "@future-agi/omega-core";
import { createAgents } from "./agents.mjs";
import { createCheckpointSaver, loadCheckpoint } from "./checkpoints.mjs";
import { createCycleTools } from "./tools.mjs";
import { cycleWorkflow } from "./workflow.mjs";

/**
 * @param {{settings: any, project: any, cycle: number, paths: any, log: any, state: any,
 *          model: any, sonar: any, git: any, github?: any}} input
 */
export async function runCycle(input) {
  const { settings, project, cycle, paths, log, state, model, sonar, git, github } = input;
  const cycleDir = paths.cycle(project.name, cycle);
  const checkpointPath = paths.checkpoint(project.name);
  const agents = createAgents(model.id);
  const tools = new ToolRegistry();
  const definitions = createCycleTools({
    settings,
    project,
    cycle,
    cycleDir,
    log,
    sonar,
    git,
    github,
    state,
    runId: state.current.runId,
    branch: state.current.branch ?? undefined,
    paths
  });
  for (const definition of definitions) tools.register(definition);
  const runtime = new OmegaRuntime({ tools, providers: new ProviderRegistry().register(model) });
  const runner = new AgentWorkflowRunner({
    runtime,
    agents: [agents.triage, agents.fixer, agents.scribe],
    onEvent: createCheckpointSaver({
      filePath: checkpointPath,
      historyPath: paths.checkpoints,
      log,
      cycle,
      project: project.name
    }),
    // Omega's tool journal refuses to re-run a tool whose effect is unknown, which would stall a
    // resumed cycle. Every Night Shift tool writes its result into the cycle folder and returns it
    // again instead of repeating the work, so the interrupted step is the only one that runs twice.
    journal: false
  });
  const workflow = cycleWorkflow({ agents });
  const saved = loadCheckpoint(checkpointPath);
  if (saved !== undefined && saved.cycle === cycle && saved.project === project.name && saved.checkpoint !== undefined) {
    const next = (saved.checkpoint.nextNodeIds ?? []).join(", ") || "the end of the cycle";
    log.line("resume", `${project.name}: cycle ${cycle} continues from the saved checkpoint (next: ${next})`);
    const output = await runner.resume(workflow, { input: saved.input }, { checkpoint: saved.checkpoint });
    return { resumed: true, status: output.status, output: output.output };
  }
  log.line("cycle", `${project.name}: cycle ${cycle} starts`);
  const output = await runner.run(workflow, { input: { cycle, project: project.name } });
  return { resumed: false, status: output.status, output: output.output };
}
