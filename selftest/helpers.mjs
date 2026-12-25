/**
 * Test helpers: a SonarQube stand-in on 127.0.0.1, a Tirion stand-in that is a Node script,
 * and a throwaway git repository holding a copy of the sample app.
 */
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const PROJECT_ROOT = fileURLToPath(new URL("..", import.meta.url));

/** The issue list the tests work from: two bugs in one file, one in another. */
export const SAMPLE_ISSUES = [
  {
    key: "AX1",
    rule: "javascript:S2871",
    severity: "CRITICAL",
    type: "BUG",
    component: "demo:sample-app/tickets.js",
    textRange: { startLine: 39 },
    message: '"Array.prototype.sort()" and "Array.prototype.toSorted()" should use a compare function'
  },
  {
    key: "AX2",
    rule: "javascript:S6679",
    severity: "MAJOR",
    type: "CODE_SMELL",
    component: "demo:sample-app/tickets.js",
    textRange: { startLine: 28 },
    message: '"Number.isNaN()" should be used to check for "NaN" value'
  },
  {
    key: "AX3",
    rule: "javascript:S3981",
    severity: "MAJOR",
    type: "BUG",
    component: "demo:sample-app/dates.js",
    textRange: { startLine: 30 },
    message: "Collection size and array length comparisons should make sense"
  }
];

/**
 * A SonarQube stand-in. It answers the four endpoints the crew reads, counts the calls, and can
 * act like a fresh analysis that closes the issue it was asked about.
 */
export async function startMockSonar(options = {}) {
  // A shared list, when a test wants the order of the calls the two stand-ins see: "pr-create" and
  // "pr-gate". Undefined means the test does not care.
  const events = options.events;
  const state = {
    issues: options.issues ?? SAMPLE_ISSUES.map((issue) => ({ ...issue })),
    gate: options.gate ?? "ERROR",
    requests: { issues: 0, gate: 0, analyses: 0 },
    // A gate read that names the night's branch: SonarQube Cloud never answers one, so it must not
    // be asked any more.
    branchGateRequests: 0,
    analysisAt: options.analysisAt ?? "2026-12-20T00:00:00+0000",
    // The gate of the pull request's own analysis. Undefined means SonarQube has not analysed the
    // pull request yet, which is a 404 until it does.
    prGate: options.prGate,
    prGateRequests: 0,
    autoResolve: options.autoResolve ?? true,
    // The keys the next analysis closes. Empty means every open issue, which is the usual stand-in
    // for a fix that worked; a list closes only those, so the rest of the queue stays for the test.
    resolve: options.resolve ?? [],
    advanceOnAnalysis: 0
  };

  const server = createServer((request, response) => {
    const url = new URL(request.url, "http://127.0.0.1");
    const send = (body) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
    };
    if (url.pathname === "/api/issues/search") {
      state.requests.issues += 1;
      const single = url.searchParams.get("issues");
      const resolved = url.searchParams.get("resolved") === "false";
      if (single !== null) {
        const found = state.issues.filter((issue) => issue.key === single);
        const open = found.filter((issue) => issue.open !== false);
        return send({ total: (resolved ? open : found).length, issues: resolved ? open : found, paging: { total: found.length } });
      }
      const open = state.issues.filter((issue) => issue.open !== false);
      return send({ total: open.length, issues: open, paging: { total: open.length } });
    }
    if (url.pathname === "/api/qualitygates/project_status") {
      if (url.searchParams.get("pullRequest") !== null) {
        state.prGateRequests += 1;
        events?.push("pr-gate");
        if (state.prGate === undefined) {
          response.writeHead(404, { "content-type": "application/json" });
          return response.end(JSON.stringify({ errors: [{ msg: "No analysis found for pull request" }] }));
        }
        return send({ projectStatus: { status: state.prGate === "CLEARED" ? "OK" : state.prGate, conditions: [] } });
      }
      state.requests.gate += 1;
      if (url.searchParams.get("branch") !== null) state.branchGateRequests += 1;
      return send({ projectStatus: { status: state.gate === "CLEARED" ? "OK" : state.gate, conditions: [] } });
    }
    if (url.pathname === "/api/project_analyses/search") {
      state.requests.analyses += 1;
      state.advanceOnAnalysis += 1;
      state.analysisAt = new Date(Date.now() + state.advanceOnAnalysis * 60_000).toISOString();
      if (state.autoResolve) {
        for (const issue of state.issues) {
          if (state.resolve.length === 0 || state.resolve.includes(issue.key)) issue.open = false;
        }
        state.gate = "CLEARED";
      }
      return send({ analyses: [{ date: state.analysisAt }] });
    }
    response.writeHead(404);
    response.end("{}");
  });

  await new Promise((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address();
  return {
    host: `http://127.0.0.1:${port}`,
    state,
    close: () =>
      new Promise((resolve) => {
        server.close(resolve);
      })
  };
}

/**
 * A GitHub stand-in for the four endpoints the crew calls when it publishes a night. It keeps the
 * pull requests it was asked to open, so a test can count them, and it can refuse a creation the
 * way a token without the pull request permission is refused.
 */
export async function startMockGithub(options = {}) {
  const events = options.events;
  const state = {
    pulls: [],
    creates: 0,
    merges: [],
    nextNumber: options.firstNumber ?? 1,
    createStatus: options.createStatus ?? 201,
    mergeStatus: options.mergeStatus ?? 200,
    lastBody: undefined
  };
  const pullJson = (pull) => ({
    number: pull.number,
    html_url: `https://github.example/${options.repo ?? "demo/repo"}/pull/${pull.number}`,
    state: pull.merged ? "closed" : "open",
    merged: pull.merged,
    merged_at: pull.merged ? "2026-12-21T05:00:00Z" : null,
    merge_commit_sha: pull.merged ? "merge1234" : null,
    head: { ref: pull.head, sha: "head1234" },
    base: { ref: pull.base }
  });
  const server = createServer((request, response) => {
    const url = new URL(request.url, "http://127.0.0.1");
    const send = (status, body) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
    };
    const list = /^\/repos\/[^/]+\/[^/]+\/pulls$/.exec(url.pathname);
    const one = /^\/repos\/[^/]+\/[^/]+\/pulls\/(\d+)$/.exec(url.pathname);
    const merge = /^\/repos\/[^/]+\/[^/]+\/pulls\/(\d+)\/merge$/.exec(url.pathname);
    if (list !== null && request.method === "GET") {
      const head = url.searchParams.get("head");
      const branch = head === null ? undefined : head.split(":")[1];
      return send(200, state.pulls.filter((pull) => pull.head === branch).map(pullJson));
    }
    if (list !== null && request.method === "POST") {
      let raw = "";
      request.on("data", (chunk) => {
        raw += String(chunk);
      });
      return request.on("end", () => {
        if (state.createStatus !== 201) {
          return send(state.createStatus, { message: "Resource not accessible by personal access token" });
        }
        state.creates += 1;
        events?.push("pr-create");
        const body = JSON.parse(raw === "" ? "{}" : raw);
        state.lastBody = body;
        const pull = { number: state.nextNumber, head: body.head, base: body.base, merged: false };
        state.nextNumber += 1;
        state.pulls.push(pull);
        return send(201, pullJson(pull));
      });
    }
    if (one !== null && request.method === "GET") {
      const pull = state.pulls.find((candidate) => candidate.number === Number(one[1]));
      if (pull === undefined) return send(404, { message: "Not Found" });
      return send(200, pullJson(pull));
    }
    if (merge !== null && request.method === "PUT") {
      if (state.mergeStatus !== 200) return send(state.mergeStatus, { message: "Pull Request is not mergeable" });
      const pull = state.pulls.find((candidate) => candidate.number === Number(merge[1]));
      if (pull === undefined) return send(404, { message: "Not Found" });
      pull.merged = true;
      state.merges.push(pull.number);
      return send(200, { merged: true, sha: "merge1234", message: "Pull Request successfully merged" });
    }
    return send(404, { message: "Not Found" });
  });
  await new Promise((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    state,
    close: () =>
      new Promise((resolve) => {
        server.close(resolve);
      })
  };
}

/**
 * A Tirion stand-in: a Node script that reads the work order on stdin, writes one line into the
 * file the work order names, and prints the JSON result object Tirion prints.
 * `--version` prints a version, `--sleep-ms N` makes it slow, `--exit N` makes it fail.
 */
export function writeFakeTirion(dir, options = {}) {
  const scriptDir = options.scriptDir ?? mkdtempSync(join(tmpdir(), "night-shift-fake-tirion-"));
  const path = join(scriptDir, options.name ?? "fake-tirion.mjs");
  const sleepMs = options.sleepMs ?? 0;
  const exitCode = options.exitCode ?? 0;
  const source = `#!/usr/bin/env node
import { appendFileSync } from "node:fs";
import { join } from "node:path";

const argv = process.argv.slice(2);
if (argv.includes("--version")) {
  process.stdout.write("tirion 9.9.9-fake\\n");
  process.exit(0);
}
let prompt = "";
for await (const chunk of process.stdin) prompt += String(chunk);
const at = argv.indexOf("--cd");
const cwd = at === -1 ? process.cwd() : argv[at + 1];
const file = /^File: (.+)$/m.exec(prompt);
const path = file === null ? "sample-app/tickets.js" : file[1].replace(/:\\d+$/, "");
appendFileSync(process.env.FAKE_TIRION_LOG ?? join(cwd, "fake-tirion-calls.txt"), "call\\n");
if (${sleepMs} > 0) await new Promise((resolve) => setTimeout(resolve, ${sleepMs}));
appendFileSync(join(cwd, path), "\\n// night-shift: fixed by the fake Tirion\\n");
process.stdout.write(JSON.stringify({
  final_text: "Made the smallest change the work order asked for.",
  outcome: { status: ${exitCode} === 0 ? "completed" : "failed" }
}));
process.exit(${exitCode});
`;
  writeFileSync(path, source);
  return path;
}

/** Child processes get a fixed PATH of system directories, never one that includes the working copy. */
const FIXED_PATH = "/usr/local/bin:/usr/bin:/bin";

/**
 * Git by absolute path. The tests never look the binary up on PATH, so a writable directory on
 * PATH cannot swap in a different git.
 */
const GIT = ["/usr/bin/git", "/usr/local/bin/git", "/bin/git"].find((candidate) => existsSync(candidate)) ?? "/usr/bin/git";

/** A throwaway repository with a copy of the project's sample app, committed and clean. */
export function makeTempRepo(prefix = "night-shift-test-") {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  mkdirSync(join(dir, "sample-app"), { recursive: true });
  cpSync(join(PROJECT_ROOT, "sample-app"), join(dir, "sample-app"), { recursive: true });
  cpSync(join(PROJECT_ROOT, "sample-app-2"), join(dir, "sample-app-2"), { recursive: true });
  cpSync(join(PROJECT_ROOT, "package.json"), join(dir, "package.json"));
  cpSync(join(PROJECT_ROOT, "night-shift.config.json"), join(dir, "night-shift.config.json"));
  const gitEnv = { ...process.env, PATH: FIXED_PATH };
  const git = (...args) => execFileSync(GIT, args, { cwd: dir, stdio: "pipe", env: gitEnv });
  git("init", "-q");
  git("config", "user.email", "crew@example.com");
  git("config", "user.name", "Night Shift");
  git("add", "-A");
  git("commit", "-qm", "sample app");
  const remote = `${dir}-remote.git`;
  execFileSync(GIT, ["init", "--bare", "-q", remote], { stdio: "pipe", env: gitEnv });
  git("remote", "add", "origin", remote);
  git("push", "-q", "origin", "HEAD");
  return {
    dir,
    remote,
    remove: () => {
      rmSync(dir, { recursive: true, force: true });
      rmSync(remote, { recursive: true, force: true });
    }
  };
}

/** The settings the crew would read from a config file, without touching the real project. */
export function testSettings({ root, sonarHost, fixerCommand, push = false, merge = false, github }) {
  return {
    root,
    hours: 1,
    intervalSeconds: 60,
    once: true,
    push,
    quiet: true,
    allowDirty: false,
    projects: [
      {
        name: "sample-app",
        dir: root,
        includePaths: ["sample-app/"],
        checkCommand: ["npm", "run", "check"],
        checkTimeoutSeconds: 120,
        sonar: { projectKey: "demo", host: sonarHost }
      }
    ],
    fixer: { command: fixerCommand, timeoutSeconds: 60, extraArgs: [] },
    sonar: {
      token: undefined,
      host: sonarHost,
      projectKey: "demo",
      analysisTimeoutSeconds: 5,
      pollSeconds: 0.05,
      prAnalysisTimeoutSeconds: 5
    },
    github: github ?? { token: undefined, repo: undefined, apiBase: "https://api.github.com", mergeMethod: "merge" },
    merge,
    modelSpec: undefined
  };
}

/** A quiet log that also keeps every line, so a test can assert on it. */
export function recordingLog() {
  const lines = [];
  return {
    lines,
    filePath: undefined,
    line(tag, message) {
      lines.push(`${tag} ${message}`);
    },
    plain(message) {
      lines.push(message);
    },
    blank() {
      lines.push("");
    }
  };
}
