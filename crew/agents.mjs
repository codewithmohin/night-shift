/**
 * The three agents of one cycle, the data block they read, and the offline model that stands in
 * for a real one when no key is set.
 *
 *   Triage  picks the one issue tonight's cycle should fix, and says why.
 *   Fixer   decides the smallest safe change, and writes the work order for Tirion.
 *   Scribe  writes the line that goes into the morning report.
 *
 * Each agent's instructions start with a marker, which is how the offline model knows which
 * agent it is answering for.
 */
export const DATA_OPEN = "<<<DATA";
export const DATA_CLOSE = "DATA>>>";

export const TRIAGE_MARKER = "[night-shift:triage]";
export const FIXER_MARKER = "[night-shift:fixer]";
export const SCRIBE_MARKER = "[night-shift:scribe]";

/** Wrap a value as a block the agents can find and parse. */
export function payloadBlock(value) {
  const text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  return `${DATA_OPEN}\n${text}\n${DATA_CLOSE}`;
}

/** Every DATA block in a prompt, parsed as JSON. */
export function readPayloads(text) {
  const source = String(text ?? "");
  const blocks = [];
  let cursor = 0;
  while (cursor < source.length) {
    const start = source.indexOf(DATA_OPEN, cursor);
    if (start === -1) break;
    const from = start + DATA_OPEN.length;
    const end = source.indexOf(DATA_CLOSE, from);
    if (end === -1) break;
    try {
      blocks.push(JSON.parse(source.slice(from, end).trim()));
    } catch {
      blocks.push(undefined);
    }
    cursor = end + DATA_CLOSE.length;
  }
  return blocks;
}

/** The first DATA block in a prompt, parsed as JSON. */
export function readPayload(text) {
  return readPayloads(text)[0];
}

/** JSON out of a model's answer, tolerating a code fence or a sentence around it. */
export function parseAnswer(text) {
  const source = String(text ?? "").trim();
  if (source === "") return undefined;
  const candidates = [source];
  const first = source.indexOf("{");
  const last = source.lastIndexOf("}");
  if (first !== -1 && last > first) candidates.push(source.slice(first, last + 1));
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed !== null && typeof parsed === "object") return parsed;
    } catch {
      continue;
    }
  }
  return undefined;
}

export const TRIAGE_INSTRUCTIONS = `${TRIAGE_MARKER}
You are the Triage agent of Night Shift, a crew that fixes SonarQube issues overnight.
You are given the open issues of one project, already sorted most severe first, and the
issues the crew already tried tonight. Choose exactly one issue for this cycle.

Rules:
- Choose an issue the crew has not tried yet.
- Prefer the most severe issue that can be fixed in one small, local edit.
- Answer with JSON only, no prose and no code fence:
  {"issueKey": "<the key of the issue>", "reason": "<one short sentence>"}
- If there is nothing to fix, answer {"issueKey": null, "reason": "the queue is empty"}.`;

export const FIXER_INSTRUCTIONS = `${FIXER_MARKER}
You are the Fixer agent of Night Shift. The Triage agent chose one SonarQube issue.
You do not edit files yourself: Tirion, the coding agent, applies the change. Your job is to
decide the smallest safe change and to say it precisely.

Rules:
- Keep the current behaviour for every input the project's tests already cover.
- One issue, one file, one small edit. Never refactor around it, never touch tests.
- Answer with JSON only, no prose and no code fence:
  {"issueKey": "<the key>", "plan": "<one or two sentences: the exact change to make>",
   "caution": "<what could break, or an empty string>"}
- If the issue cannot be fixed safely in one small edit, answer
  {"issueKey": "<the key>", "plan": "", "caution": "skip: <why>"}.`;

export const SCRIBE_INSTRUCTIONS = `${SCRIBE_MARKER}
You are the Scribe agent of Night Shift. You are given what one cycle did: the issue, the change
Tirion made, the checks, and whether SonarQube confirmed the fix.

Write the one line this cycle contributes to the morning report. Be plain and honest: say what
changed, and say so when a check failed or SonarQube has not confirmed yet. One or two sentences,
no markdown heading, no bullet, no emoji.`;

/** @param {string} modelId */
export function createAgents(modelId) {
  return {
    triage: { id: "triage", name: "Triage agent", model: modelId, tools: [], instructions: TRIAGE_INSTRUCTIONS },
    fixer: { id: "fixer", name: "Fixer agent", model: modelId, tools: [], instructions: FIXER_INSTRUCTIONS },
    scribe: { id: "scribe", name: "Scribe agent", model: modelId, tools: [], instructions: SCRIBE_INSTRUCTIONS }
  };
}

/** The work order Tirion receives. Fixed template, filled from the issue and the Fixer's plan. */
export function buildWorkOrder({ issue, plan, caution, project }) {
  const location = issue.line === undefined ? issue.path : `${issue.path}:${issue.line}`;
  const skip = typeof caution === "string" && caution.startsWith("skip:");
  if (skip) return undefined;
  return [
    "You are fixing exactly one SonarQube issue in this repository.",
    "",
    `Project: ${project}`,
    `File: ${location}`,
    `Rule: ${issue.rule} (${issue.severity}, ${issue.type})`,
    `SonarQube says: ${issue.message}`,
    "",
    "What to do:",
    `1. Open ${issue.path} and read the code around line ${issue.line ?? 1}.`,
    `2. Make the smallest change that removes this exact problem. The plan from the crew: ${plan}`,
    "3. Change nothing else. Do not touch tests, do not reformat the file, do not rename anything.",
    "4. Run `npm run check` and make sure it passes.",
    "5. Reply with one short paragraph: what you changed, and why it is safe.",
    "",
    caution === undefined || caution === "" ? "" : `Watch out for: ${caution}`,
    "If the issue cannot be fixed safely in one small edit, change nothing and reply starting with SKIP: and the reason."
  ]
    .filter((line) => line !== "")
    .join("\n");
}

/** Pick the first candidate: the list already arrives most severe first. */
export function offlineTriage(payload) {
  const candidates = payload?.issues ?? [];
  const first = candidates[0];
  if (first === undefined) return { issueKey: null, reason: "the queue is empty" };
  return {
    issueKey: first.key,
    reason: `most severe open issue in ${first.path} (${first.severity}, ${first.rule})`
  };
}

export function offlineFixer(text) {
  const [scan, decision] = readPayloads(text);
  const chosen = decision?.issueKey;
  const issue = (scan?.issues ?? []).find((candidate) => candidate.key === chosen);
  if (issue === undefined) return { issueKey: chosen ?? null, plan: "", caution: "skip: the issue is no longer in the queue" };
  return {
    issueKey: issue.key,
    plan: `resolve ${issue.rule} at ${issue.path}:${issue.line ?? 1} by changing only what the rule points at, so the code keeps its current behaviour`,
    caution: ""
  };
}

/** The Scribe's line, written from the three blocks the workflow gives it. */
export function offlineScribe(text) {
  const [work, verify, publish] = readPayloads(text);
  const cycleMatch = /CYCLE:\s*(\d+)/.exec(String(text ?? ""));
  const cycle = cycleMatch === null ? "?" : cycleMatch[1];
  if (work === undefined || work.applied !== true || work.issue === null || work.issue === undefined) {
    return `Cycle ${cycle}: nothing to fix, the queue was empty or the change was skipped.`;
  }
  const issue = work.issue;
  const outcome = publish?.outcome ?? "unknown";
  const checks = verify?.passed === true ? "the project's checks passed" : "the project's checks did not pass";
  const words = {
    fixed: "and SonarQube confirmed the issue is gone",
    unconfirmed: "and SonarQube has not confirmed it yet",
    committed: "and it is committed locally, not pushed",
    discarded: "so the change was thrown away",
    reverted: "so the change was reverted",
    "no-change": "but Tirion changed nothing"
  };
  const ending = words[outcome] ?? `outcome ${outcome}`;
  return `Cycle ${cycle}: ${issue.rule} in ${issue.path}:${issue.line ?? 1}, ${checks} ${ending}.`;
}

/** The offline model: answers every agent call from the prompt it was given. */
export function offlineAnswer(request) {
  const system = (request.messages ?? []).find((message) => message.role === "system");
  const instructions = String(system?.content ?? "");
  const lastUser = [...(request.messages ?? [])].reverse().find((message) => message.role === "user");
  const payload = readPayload(lastUser?.content);
  if (instructions.includes(TRIAGE_MARKER)) return { content: JSON.stringify(offlineTriage(payload)) };
  if (instructions.includes(FIXER_MARKER)) return { content: JSON.stringify(offlineFixer(lastUser?.content)) };
  if (instructions.includes(SCRIBE_MARKER)) return { content: offlineScribe(lastUser?.content) };
  return { content: "{}" };
}
