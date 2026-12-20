/**
 * Tirion, driven headlessly: `tirion --prompt -` reads the work order on stdin, edits the
 * repository and prints one JSON result object. The work order never travels on the command
 * line, so a SonarQube message or a model's words can never become an argument.
 */
import { runCommand } from "./exec.mjs";

/**
 * The arguments of one headless run. The prompt is the only variable, and it arrives on stdin.
 * @param {{timeoutSeconds?: number, extraArgs?: string[]}} options
 */
export function tirionArgs(options = {}) {
  const { timeoutSeconds = 900, extraArgs = [] } = options;
  return [
    "--prompt",
    "-",
    "--format",
    "result-json",
    "--mode",
    "build",
    "--prompt-permission-mode",
    "allow-and-record",
    "--timeout",
    String(timeoutSeconds),
    ...extraArgs
  ];
}

/** The last JSON object in a stream of text: Tirion's `--format result-json` answer. */
export function parseTirionResult(stdout) {
  const text = String(stdout ?? "").trim();
  if (text === "") return undefined;
  const candidates = [text, ...text.split("\n").reverse()];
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

/**
 * Run Tirion once on one work order.
 * @param {{command: string[], cwd: string, prompt: string, timeoutSeconds?: number, extraArgs?: string[]}} options
 */
export async function runTirion(options) {
  const { command, cwd, prompt, timeoutSeconds = 900, extraArgs = [] } = options;
  const [binary, ...prefix] = command;
  const run = await runCommand({
    command: binary,
    args: [...prefix, "--cd", cwd, ...tirionArgs({ timeoutSeconds, extraArgs })],
    cwd,
    input: prompt,
    timeoutMs: (timeoutSeconds + 60) * 1000
  });
  const result = parseTirionResult(run.stdout);
  const status = result?.outcome?.status;
  return {
    ok: run.code === 0 && status !== "failed" && status !== "incomplete",
    exitCode: run.code,
    status: status ?? (run.code === 0 ? "completed" : "failed"),
    finalText: typeof result?.final_text === "string" ? result.final_text : "",
    stderr: run.stderr,
    timedOut: run.timedOut,
    durationMs: run.durationMs,
    raw: result
  };
}

/** `tirion --version`, to fail early with a clear message instead of mid-night. */
export async function tirionVersion(command) {
  const [binary, ...prefix] = command;
  const run = await runCommand({ command: binary, args: [...prefix, "--version"], timeoutMs: 30_000 });
  return { ok: run.code === 0, version: run.stdout.trim() || run.stderr.trim(), code: run.code };
}
