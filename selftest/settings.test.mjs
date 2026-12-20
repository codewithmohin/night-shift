import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs, readDotEnv, resolveSettings, splitCommand, SettingsError } from "../crew/settings.mjs";

function tempRoot(files = {}) {
  const dir = mkdtempSync(join(tmpdir(), "night-shift-settings-"));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  return dir;
}

const CONFIG = JSON.stringify({
  projects: [{ name: "sample-app", path: ".", includePaths: ["sample-app/"] }],
  fixer: { timeoutSeconds: 120 }
});

test("the flags default to six hours and one cycle every ten minutes", () => {
  const options = parseArgs([]);
  const dir = tempRoot({ "night-shift.config.json": CONFIG });
  const settings = resolveSettings({ argv: [], env: {}, root: dir });
  assert.equal(options.hours, undefined);
  assert.equal(settings.hours, 6);
  assert.equal(settings.intervalSeconds, 600);
  assert.equal(settings.push, true);
  rmSync(dir, { recursive: true, force: true });
});

test("the flags are read as given", () => {
  const dir = tempRoot({ "night-shift.config.json": CONFIG });
  const settings = resolveSettings({ argv: ["--hours", "2", "--interval", "30", "--once", "--no-push", "--quiet"], env: {}, root: dir });
  assert.equal(settings.hours, 2);
  assert.equal(settings.intervalSeconds, 30);
  assert.equal(settings.once, true);
  assert.equal(settings.push, false);
  assert.equal(settings.quiet, true);
  rmSync(dir, { recursive: true, force: true });
});

test("an unknown flag is refused, not ignored", () => {
  assert.throws(() => parseArgs(["--hours-please"]), SettingsError);
  assert.throws(() => parseArgs(["--hours"]), SettingsError);
});

test("a project is resolved with its path and its check defaulted", () => {
  const dir = tempRoot({ "night-shift.config.json": CONFIG });
  const settings = resolveSettings({ argv: [], env: {}, root: dir });
  const project = settings.projects[0];
  assert.equal(project.name, "sample-app");
  assert.equal(project.dir, dir);
  assert.deepEqual(project.includePaths, ["sample-app/"]);
  assert.deepEqual(project.checkCommand, ["npm", "run", "check"]);
  assert.equal(settings.fixer.timeoutSeconds, 120);
  rmSync(dir, { recursive: true, force: true });
});

test("two projects with the same name are refused, with the reason", () => {
  const dir = tempRoot({
    "night-shift.config.json": JSON.stringify({ projects: [{ name: "same", path: "." }, { name: "same", path: "." }] })
  });
  assert.throws(() => resolveSettings({ argv: [], env: {}, root: dir }), /two projects are called "same"/);
  rmSync(dir, { recursive: true, force: true });
});

test("a .env file is read, and the real environment wins", () => {
  const dir = tempRoot({
    "night-shift.config.json": CONFIG,
    ".env": "# a comment\nSONAR_TOKEN=from-file\nSONAR_PROJECT_KEY=\"quoted-key\"\n"
  });
  const fromFile = resolveSettings({ argv: [], env: {}, root: dir });
  assert.equal(fromFile.sonar.token, "from-file");
  assert.equal(fromFile.sonar.projectKey, "quoted-key");
  const fromEnv = resolveSettings({ argv: [], env: { SONAR_TOKEN: "from-env" }, root: dir });
  assert.equal(fromEnv.sonar.token, "from-env");
  assert.deepEqual(readDotEnv(join(dir, ".env")), { SONAR_TOKEN: "from-file", SONAR_PROJECT_KEY: "quoted-key" });
  rmSync(dir, { recursive: true, force: true });
});

test("--target works without a config file", () => {
  const dir = tempRoot();
  const settings = resolveSettings({ argv: ["--target", dir], env: {}, root: dir });
  assert.equal(settings.projects.length, 1);
  assert.equal(settings.projects[0].dir, dir);
  rmSync(dir, { recursive: true, force: true });
});

test("with no config and no target, the crew says what is missing", () => {
  const dir = tempRoot();
  assert.throws(() => resolveSettings({ argv: [], env: {}, root: dir }), /no night-shift.config.json/);
  rmSync(dir, { recursive: true, force: true });
});

test("a command string is split on spaces", () => {
  assert.deepEqual(splitCommand("tirion --quiet"), ["tirion", "--quiet"]);
});
