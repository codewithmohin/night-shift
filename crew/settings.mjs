/**
 * Flags, environment and night-shift.config.json, resolved once into the settings the whole
 * crew reads. Nothing here starts work; it only refuses to start with a setting that cannot work.
 */
import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";

export class SettingsError extends Error {
  constructor(message) {
    super(message);
    this.name = "SettingsError";
  }
}

export const DEFAULTS = {
  hours: 6,
  intervalSeconds: 600,
  push: true,
  quiet: false,
  configFile: "night-shift.config.json",
  fixerCommand: ["tirion"],
  fixerTimeoutSeconds: 900,
  analysisTimeoutSeconds: 480,
  pollSeconds: 15,
  checkCommand: ["npm", "run", "check"],
  checkTimeoutSeconds: 180,
  mergeMethod: "merge",
  githubApiBase: "https://api.github.com"
};

const FLAGS_WITH_VALUE = ["--hours", "--interval", "--target", "--config", "--run-id"];
const FLAGS_ON_OFF = ["--push", "--no-push", "--merge", "--no-merge", "--once", "--quiet", "--help", "--allow-dirty"];

/** Parse `--hours 6 --interval 600`. Unknown flags are refused, not ignored. */
export function parseArgs(argv) {
  const options = { projects: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (FLAGS_ON_OFF.includes(flag)) {
      if (flag === "--help") options.help = true;
      if (flag === "--once") options.once = true;
      if (flag === "--quiet") options.quiet = true;
      if (flag === "--push") options.push = true;
      if (flag === "--no-push") options.push = false;
      if (flag === "--merge") options.merge = true;
      if (flag === "--no-merge") options.merge = false;
      if (flag === "--allow-dirty") options.allowDirty = true;
      continue;
    }
    if (FLAGS_WITH_VALUE.includes(flag)) {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith("--")) throw new SettingsError(`${flag} needs a value`);
      index += 1;
      if (flag === "--hours") options.hours = Number(value);
      if (flag === "--interval") options.intervalSeconds = Number(value);
      if (flag === "--target") options.projects.push({ name: "target", path: value });
      if (flag === "--config") options.configFile = value;
      if (flag === "--run-id") options.runId = value;
      continue;
    }
    throw new SettingsError(`unknown flag ${flag}. Try --help.`);
  }
  return options;
}

/** A .env file as a record. Real environment variables win; nothing is written to process.env. */
export function readDotEnv(filePath) {
  if (!existsSync(filePath)) return {};
  const values = {};
  for (const rawLine of readFileSync(filePath, "utf8").split("\n")) {
    const line = rawLine.trim();
    if (line === "" || line.startsWith("#")) continue;
    const at = line.indexOf("=");
    if (at <= 0) continue;
    const key = line.slice(0, at).trim();
    const value = line.slice(at + 1).trim().replaceAll(/^["']|["']$/g, "");
    values[key] = value;
  }
  return values;
}

function numberOr(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/** One project, with its paths resolved and its defaults filled in. */
export function resolveProject(entry, root, index) {
  const name = entry.name ?? `project-${index + 1}`;
  if (typeof name !== "string" || name.trim() === "") throw new SettingsError("a project needs a name");
  const path = entry.path ?? ".";
  const dir = isAbsolute(path) ? path : resolve(root, path);
  const includePaths = Array.isArray(entry.includePaths) ? entry.includePaths.map(String) : [];
  const check = entry.checks ?? {};
  const command = Array.isArray(check.command) && check.command.length > 0 ? check.command.map(String) : DEFAULTS.checkCommand;
  const sonar = entry.sonar ?? {};
  return {
    name,
    dir,
    includePaths,
    checkCommand: command,
    checkTimeoutSeconds: numberOr(check.timeoutSeconds, DEFAULTS.checkTimeoutSeconds),
    sonar: {
      projectKey: sonar.projectKey,
      host: sonar.host
    }
  };
}

/** Two projects with the same name would share state keys: refuse instead of mixing them up. */
export function assertUniqueNames(projects) {
  const seen = new Set();
  for (const project of projects) {
    if (seen.has(project.name)) throw new SettingsError(`two projects are called "${project.name}": give them different names`);
    seen.add(project.name);
  }
  return projects;
}

/**
 * @param {{argv: string[], env: Record<string, string | undefined>, root: string}} input
 */
export function resolveSettings(input) {
  const { argv, env, root } = input;
  const flags = parseArgs(argv);
  if (flags.help) return { help: true };

  const dotEnv = readDotEnv(join(root, ".env"));
  const read = (name) => {
    const fromEnv = env[name];
    if (fromEnv !== undefined && fromEnv !== "") return fromEnv;
    const fromFile = dotEnv[name];
    return fromFile === undefined || fromFile === "" ? undefined : fromFile;
  };

  const configPath = resolve(root, flags.configFile ?? DEFAULTS.configFile);
  let config = {};
  if (existsSync(configPath)) {
    try {
      config = JSON.parse(readFileSync(configPath, "utf8"));
    } catch (error) {
      throw new SettingsError(`${configPath} is not valid JSON: ${error.message}`);
    }
  } else if (flags.projects.length === 0) {
    throw new SettingsError(`no ${DEFAULTS.configFile} in ${root}, and no --target given`);
  }

  const entries = flags.projects.length > 0 ? flags.projects : (config.projects ?? []);
  if (!Array.isArray(entries) || entries.length === 0) throw new SettingsError("the config lists no projects");
  const projects = assertUniqueNames(entries.map((entry, index) => resolveProject(entry, root, index)));

  const hours = numberOr(flags.hours, numberOr(config.hours, DEFAULTS.hours));
  const intervalSeconds = Math.max(5, numberOr(flags.intervalSeconds, numberOr(config.intervalSeconds, DEFAULTS.intervalSeconds)));
  const fixer = config.fixer ?? {};
  const sonarDefaults = config.sonar ?? {};
  const githubDefaults = config.github ?? {};
  const analysisTimeoutSeconds = numberOr(sonarDefaults.analysisTimeoutSeconds, DEFAULTS.analysisTimeoutSeconds);

  return {
    root,
    configPath,
    hours,
    intervalSeconds,
    once: flags.once === true,
    push: flags.push === undefined ? read("GIT_PUSH") !== "0" : flags.push,
    quiet: flags.quiet === true,
    allowDirty: flags.allowDirty === true,
    runId: flags.runId,
    projects,
    fixer: {
      // TIRION_BIN wins, so a different binary needs no edit of the config file.
      command:
        read("TIRION_BIN") !== undefined
          ? splitCommand(read("TIRION_BIN"))
          : Array.isArray(fixer.command) && fixer.command.length > 0
            ? fixer.command.map(String)
            : DEFAULTS.fixerCommand,
      timeoutSeconds: numberOr(fixer.timeoutSeconds, numberOr(read("TIRION_TIMEOUT_SECONDS"), DEFAULTS.fixerTimeoutSeconds)),
      extraArgs: Array.isArray(fixer.extraArgs) ? fixer.extraArgs.map(String) : []
    },
    sonar: {
      token: read("SONAR_TOKEN"),
      host: read("SONAR_HOST_URL") ?? sonarDefaults.host,
      projectKey: read("SONAR_PROJECT_KEY") ?? sonarDefaults.projectKey,
      analysisTimeoutSeconds,
      pollSeconds: numberOr(sonarDefaults.pollSeconds, DEFAULTS.pollSeconds),
      prAnalysisTimeoutSeconds: numberOr(sonarDefaults.prAnalysisTimeoutSeconds, analysisTimeoutSeconds)
    },
    github: {
      // A token that may push the branch and open the pull request: "Contents: write" and
      // "Pull requests: write" on a fine-grained token, or the "repo" scope on a classic one.
      token: read("GITHUB_TOKEN") ?? read("GH_TOKEN"),
      repo: read("GITHUB_REPOSITORY") ?? githubDefaults.repository,
      baseBranch: githubDefaults.baseBranch,
      apiBase: read("GITHUB_API_URL") ?? DEFAULTS.githubApiBase,
      mergeMethod: typeof githubDefaults.mergeMethod === "string" ? githubDefaults.mergeMethod : DEFAULTS.mergeMethod
    },
    merge: flags.merge === undefined ? githubDefaults.merge === true : flags.merge,
    modelSpec: read("OMEGA_LIVE_MODEL")
  };
}

/** "tirion --quiet" -> ["tirion", "--quiet"] */
export function splitCommand(text) {
  return String(text).split(/\s+/).filter((part) => part !== "");
}

export const HELP = `Night Shift: an Omega agent crew that fixes SonarQube issues through Tirion.

  node crew/run.mjs [flags]

  --hours N          how long the night lasts (default 6)
  --interval N       seconds between cycles (default 600)
  --once             one cycle, then stop: the safe first run
  --merge            merge the night's pull request, but only when its gate is OK (default: off,
                     the pull request is left open for you)
  --no-push          commit fixes on the night's branch locally and push nothing
  --target DIR       work on DIR instead of the projects in night-shift.config.json
  --config FILE      read another config file
  --run-id ID        name this night instead of using its start time
  --quiet            write the log file only
  --allow-dirty      start even when the git tree has uncommitted changes
  --help             this text
`;
