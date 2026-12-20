import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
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

test("an issue is recorded once, whatever the outcome", () => {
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
