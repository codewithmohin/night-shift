import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseTirionResult, runTirion, tirionArgs, tirionVersion } from "../crew/tirion.mjs";
import { makeTempRepo, writeFakeTirion } from "./helpers.mjs";

test("a result object is found in plain JSON and in a stream", () => {
  assert.deepEqual(parseTirionResult('{"final_text":"done","outcome":{"status":"completed"}}'), {
    final_text: "done",
    outcome: { status: "completed" }
  });
  assert.equal(parseTirionResult('warning\n{"final_text":"x"}\n').final_text, "x");
  assert.equal(parseTirionResult("not json at all"), undefined);
  assert.equal(parseTirionResult(""), undefined);
});

test("the headless arguments read the prompt on stdin", () => {
  const args = tirionArgs({ timeoutSeconds: 120 });
  assert.deepEqual(args.slice(0, 4), ["--prompt", "-", "--format", "result-json"]);
  assert.equal(args.includes("--cd"), false, "the working directory is added by the caller");
  assert.equal(args[args.indexOf("--timeout") + 1], "120");
});

test("a work order reaches Tirion on stdin and the change is made", async () => {
  const repo = makeTempRepo("night-shift-tirion-");
  const fake = writeFakeTirion(repo.dir);
  try {
    const run = await runTirion({
      command: [process.execPath, fake],
      cwd: repo.dir,
      prompt: "Project: demo\nFile: sample-app/tickets.js:39\nRule: javascript:S2871\n",
      timeoutSeconds: 30
    });
    assert.equal(run.ok, true);
    assert.equal(run.status, "completed");
    assert.match(run.finalText, /smallest change/);
    assert.match(readFileSync(join(repo.dir, "sample-app/tickets.js"), "utf8"), /fixed by the fake Tirion/);
  } finally {
    repo.remove();
  }
});

test("a failing Tirion run is reported as a failure, not a fix", async () => {
  const repo = makeTempRepo("night-shift-tirion-fail-");
  const fake = writeFakeTirion(repo.dir, { exitCode: 1 });
  try {
    const run = await runTirion({ command: [process.execPath, fake], cwd: repo.dir, prompt: "File: sample-app/tickets.js:1", timeoutSeconds: 30 });
    assert.equal(run.ok, false);
    assert.equal(run.status, "failed");
    assert.equal(run.exitCode, 1);
  } finally {
    repo.remove();
  }
});

test("the version is read, and a missing binary is reported", async () => {
  const repo = makeTempRepo("night-shift-tirion-version-");
  const fake = writeFakeTirion(repo.dir);
  try {
    const found = await tirionVersion([process.execPath, fake]);
    assert.equal(found.ok, true);
    assert.match(found.version, /tirion 9\.9\.9-fake/);
    const missing = await tirionVersion(["definitely-not-tirion-here"]);
    assert.equal(missing.ok, false);
  } finally {
    repo.remove();
  }
});
