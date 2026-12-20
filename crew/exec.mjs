/**
 * Running one command with a fixed argument list and no shell, so nothing that comes from
 * SonarQube or from a model can be read as shell syntax.
 */
import { spawn } from "node:child_process";

/**
 * @param {{command: string, args?: string[], cwd?: string, timeoutMs?: number, input?: string | null, env?: Record<string, string>}} options
 * @returns {Promise<{code: number, stdout: string, stderr: string, timedOut: boolean, durationMs: number}>}
 */
export function runCommand(options) {
  const { command, args = [], cwd, timeoutMs = 120_000, input = null, env = {} } = options;
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const child = spawn(command, args, {
      cwd,
      env: { ...process.env, ...env },
      stdio: ["pipe", "pipe", "pipe"],
      shell: false
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let settled = false;
    const finish = (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut, durationMs: Date.now() - startedAt });
    };
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);
    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    child.on("error", (error) => {
      stderr = `${stderr}${error.message}`;
      finish(-1);
    });
    child.on("close", (code) => {
      finish(typeof code === "number" ? code : -1);
    });
    child.stdin.on("error", () => {});
    child.stdin.end(input === null ? "" : input);
  });
}
