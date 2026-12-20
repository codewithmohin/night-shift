/**
 * One cycle, as an Omega workflow. Each step is a superstep, so Omega takes a checkpoint after
 * every one of them: a process killed during `apply_fix` resumes there, with the scan and the
 * Triage decision already on disk.
 *
 *   input -> scan -> triage -> fixer -> apply_fix -> verify -> publish -> scribe -> record
 */
import { agentStep, defineWorkflow, inputStep, outputStep, toolStep } from "@future-agi/omega-core";
import { DATA_CLOSE, DATA_OPEN } from "./agents.mjs";

const block = (template) => `${DATA_OPEN}\n${template}\n${DATA_CLOSE}`;

/**
 * @param {{agents: any}} options
 */
export function cycleWorkflow(options) {
  const { agents } = options;
  return defineWorkflow({
    id: "night-shift-cycle",
    name: "Night Shift cycle",
    steps: [
      inputStep(),
      toolStep("scan", "scan", { arguments: { project: "{{input.project}}", cycle: "{{input.cycle}}" } }),
      agentStep("triage", agents.triage, {
        input: [
          "CYCLE: {{input.cycle}}",
          "PROJECT: {{input.project}}",
          "OPEN ISSUES AND WHAT WAS ALREADY TRIED:",
          block("{{nodes.scan.content}}"),
          "Answer with the JSON object described in your instructions."
        ].join("\n")
      }),
      agentStep("fixer", agents.fixer, {
        input: [
          "CYCLE: {{input.cycle}}",
          "PROJECT: {{input.project}}",
          "OPEN ISSUES:",
          block("{{nodes.scan.content}}"),
          "THE TRIAGE AGENT CHOSE:",
          block("{{nodes.triage.content}}"),
          "Answer with the JSON object described in your instructions."
        ].join("\n")
      }),
      toolStep("apply_fix", "apply_fix", { arguments: { workOrder: "{{nodes.fixer.content}}" } }),
      toolStep("verify", "verify", {
        arguments: { issueKey: "{{nodes.apply_fix.content.issueKey}}", applied: "{{nodes.apply_fix.content.applied}}" }
      }),
      toolStep("publish", "publish", {
        arguments: {
          issueKey: "{{nodes.apply_fix.content.issueKey}}",
          applied: "{{nodes.apply_fix.content.applied}}",
          passed: "{{nodes.verify.content.passed}}"
        }
      }),
      agentStep("scribe", agents.scribe, {
        input: [
          "CYCLE: {{input.cycle}}",
          "PROJECT: {{input.project}}",
          "THE CHANGE:",
          block("{{nodes.apply_fix.content}}"),
          "THE CHECKS:",
          block("{{nodes.verify.content}}"),
          "WHAT WAS PUBLISHED:",
          block("{{nodes.publish.content}}"),
          "Write the line for the morning report."
        ].join("\n")
      }),
      toolStep("record", "record", {
        arguments: {
          note: "{{nodes.scribe.content}}",
          outcome: "{{nodes.publish.content.outcome}}",
          issueKey: "{{nodes.apply_fix.content.issueKey}}",
          applied: "{{nodes.apply_fix.content.applied}}"
        }
      }),
      outputStep("final", { inputFrom: "nodes.record.content" })
    ]
  }).workflow;
}
