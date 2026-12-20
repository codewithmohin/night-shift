import assert from "node:assert/strict";
import test from "node:test";
import { createSonar, severityRank, SonarError } from "../crew/sonar.mjs";
import { startMockSonar } from "./helpers.mjs";

test("the open issues come back most severe first, with the project prefix removed", async () => {
  const mock = await startMockSonar();
  try {
    const sonar = createSonar({ host: mock.host, projectKey: "demo" });
    const found = await sonar.listIssues();
    assert.equal(found.total, 3);
    assert.equal(found.issues[0].key, "AX1");
    assert.equal(found.issues[0].severity, "CRITICAL");
    assert.equal(found.issues[0].path, "sample-app/tickets.js");
    assert.equal(found.issues[0].line, 39);
    assert.equal(severityRank("CRITICAL") < severityRank("MAJOR"), true);
  } finally {
    await mock.close();
  }
});

test("one issue can be asked about, before and after the analysis closes it", async () => {
  const mock = await startMockSonar();
  try {
    const sonar = createSonar({ host: mock.host, projectKey: "demo" });
    assert.equal(await sonar.isIssueOpen("AX1"), true);
    mock.state.issues = mock.state.issues.map((issue) => ({ ...issue, open: false }));
    assert.equal(await sonar.isIssueOpen("AX1"), false);
    assert.equal(await sonar.isIssueOpen("NOT-A-KEY"), undefined);
  } finally {
    await mock.close();
  }
});

test("the gate status and the newest analysis are read", async () => {
  const mock = await startMockSonar({ gate: "ERROR" });
  try {
    const sonar = createSonar({ host: mock.host, projectKey: "demo" });
    assert.equal((await sonar.gate()).status, "ERROR");
    const analysis = await sonar.lastAnalysis();
    assert.equal(typeof analysis.date, "string");
  } finally {
    await mock.close();
  }
});

test("a project with no key is refused before any request", () => {
  assert.throws(() => createSonar({ host: "http://127.0.0.1:1", projectKey: "" }), SonarError);
});

test("a failing endpoint raises a SonarError with the status", async () => {
  const mock = await startMockSonar();
  try {
    const sonar = createSonar({ host: mock.host, projectKey: "demo" });
    const broken = { ...sonar };
    const response = await fetch(`${mock.host}/nope`);
    assert.equal(response.status, 404);
    await assert.rejects(async () => {
      const failing = createSonar({ host: `${mock.host}/missing`, projectKey: "demo" });
      await failing.gate();
    }, SonarError);
    assert.equal(broken.projectKey, "demo");
  } finally {
    await mock.close();
  }
});
