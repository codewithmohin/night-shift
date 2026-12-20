import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createStateStore, emptyState } from "../crew/state.mjs";

function fresh(file) {
  const store = createStateStore(file);
  store.load(
    emptyState({
      runId: "night",
      startedAt: "2026-12-20T19:00:00.000Z",
      deadline: "2026-12-21T01:00:00.000Z",
      hours: 6,
      intervalSeconds: 600
    })
  );
  return store;
}

test("a retired issue keeps its first record, whatever happens later", () => {
  const dir = mkdtempSync(join(tmpdir(), "night-shift-state-"));
  const file = join(dir, "state.json");
  const store = fresh(file);
  store.recordAttempt("sample-app", "AX1", "fixed", { rule: "javascript:S2871" });
  const again = store.recordAttempt("sample-app", "AX1", "failed");
  assert.equal(again.outcome, "fixed");
  assert.equal(store.current.totals.fixed, 1);
  assert.equal(store.current.totals.failed, 0);
  assert.equal(store.wasAttempted("sample-app", "AX1"), true);
  assert.equal(store.wasAttempted("sample-app", "AX2"), false);
  const onDisk = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(onDisk.attempts["sample-app::AX1"].rule, "javascript:S2871");
  rmSync(dir, { recursive: true, force: true });
});

test("only a definite outcome retires an issue", () => {
  const dir = mkdtempSync(join(tmpdir(), "night-shift-state-"));
  const file = join(dir, "state.json");
  const store = fresh(file);
  const retired = { FIXED: "fixed", DISCARDED: "discarded", REVERTED: "reverted" };
  const unfinished = {
    CANCELLED: "cancelled",
    UNCONFIRMED: "unconfirmed",
    COMMITTED: "committed",
    NOCHANGE: "no-change",
    FAILED: "failed"
  };
  for (const [key, outcome] of Object.entries(retired)) store.recordAttempt("sample-app", key, outcome);
  for (const [key, outcome] of Object.entries(unfinished)) store.recordAttempt("sample-app", key, outcome);
  for (const key of Object.keys(retired)) {
    assert.equal(store.wasAttempted("sample-app", key), true, `${retired[key]} ends the issue's night`);
  }
  for (const key of Object.keys(unfinished)) {
    assert.equal(store.wasAttempted("sample-app", key), false, `${unfinished[key]} leaves the issue in the queue`);
  }
  rmSync(dir, { recursive: true, force: true });
});

test("a cancelled attempt is tried again, and the retry is what the state keeps", () => {
  const dir = mkdtempSync(join(tmpdir(), "night-shift-state-"));
  const file = join(dir, "state.json");
  const store = fresh(file);
  const first = store.recordAttempt("sample-app", "AX1", "cancelled", { rule: "javascript:S7773" });
  assert.equal(first.retired, false);
  assert.equal(first.tries, 1);
  assert.equal(store.wasAttempted("sample-app", "AX1"), false, "the next cycle takes the issue again");
  assert.equal(store.current.totals.cancelled, 1);

  const retry = store.recordAttempt("sample-app", "AX1", "fixed", { commit: "abc1234" });
  assert.equal(retry.outcome, "fixed");
  assert.equal(retry.retired, true);
  assert.equal(retry.tries, 2, "the record counts both tries");
  assert.equal(retry.commit, "abc1234");
  assert.equal(store.wasAttempted("sample-app", "AX1"), true);
  assert.equal(store.current.totals.cancelled, 0, "the retry replaced the cancelled attempt in the totals");
  assert.equal(store.current.totals.fixed, 1);
  rmSync(dir, { recursive: true, force: true });
});

test("a record from an older night, written before the retry change, is still judged by its outcome", () => {
  const dir = mkdtempSync(join(tmpdir(), "night-shift-state-"));
  const file = join(dir, "state.json");
  writeFileSync(
    file,
    JSON.stringify({
      runId: "older-night",
      attempts: {
        "sample-app::OLD1": { project: "sample-app", issueKey: "OLD1", outcome: "fixed" },
        "sample-app::OLD2": { project: "sample-app", issueKey: "OLD2", outcome: "unconfirmed" }
      }
    })
  );
  const store = createStateStore(file);
  store.reload();
  assert.equal(store.wasAttempted("sample-app", "OLD1"), true);
  assert.equal(store.wasAttempted("sample-app", "OLD2"), false);
  rmSync(dir, { recursive: true, force: true });
});

test("a second process sees the attempts the first one recorded", () => {
  const dir = mkdtempSync(join(tmpdir(), "night-shift-state-"));
  const file = join(dir, "state.json");
  const first = fresh(file);
  first.recordAttempt("sample-app", "AX1", "fixed");
  const second = createStateStore(file);
  second.reload();
  assert.equal(second.wasAttempted("sample-app", "AX1"), true);
  assert.equal(second.current.runId, "night");
  rmSync(dir, { recursive: true, force: true });
});

test("the night can be closed with a reason", () => {
  const dir = mkdtempSync(join(tmpdir(), "night-shift-state-"));
  const file = join(dir, "state.json");
  const store = fresh(file);
  store.setCycle(4);
  store.countIdle();
  store.finish("deadline");
  assert.equal(store.current.cycle, 4);
  assert.equal(store.current.totals.idleCycles, 1);
  assert.equal(store.current.stopReason, "deadline");
  assert.equal(typeof store.current.finishedAt, "string");
  rmSync(dir, { recursive: true, force: true });
});
