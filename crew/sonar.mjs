/**
 * A small SonarQube Web API client: the open issues of one project, one issue, the quality
 * gate, and the date of the newest analysis. Read-only, so a token with Browse rights is enough.
 */

const SEVERITY_ORDER = ["BLOCKER", "CRITICAL", "MAJOR", "MINOR", "INFO"];

export class SonarError extends Error {
  constructor(message, status) {
    super(message);
    this.name = "SonarError";
    this.status = status;
  }
}

/** "codewithmohin_night-shift:sample-app/tickets.js" -> "sample-app/tickets.js" */
function filePathOf(component) {
  const at = component.indexOf(":");
  return at === -1 ? component : component.slice(at + 1);
}

export function severityRank(severity) {
  const rank = SEVERITY_ORDER.indexOf(severity);
  return rank === -1 ? SEVERITY_ORDER.length : rank;
}

function normaliseIssue(issue) {
  return {
    key: issue.key,
    rule: issue.rule,
    severity: issue.severity,
    type: issue.type,
    path: filePathOf(issue.component),
    line: issue.textRange === undefined ? undefined : issue.textRange.startLine,
    message: issue.message
  };
}

/**
 * @param {{host?: string, token?: string, projectKey: string, fetchImpl?: typeof fetch}} options
 */
export function createSonar(options) {
  const { host = "https://sonarcloud.io", token, projectKey, fetchImpl = fetch } = options;
  if (projectKey === undefined || projectKey === "") {
    throw new SonarError("no SonarQube project key: set SONAR_PROJECT_KEY or sonar.projectKey", 0);
  }
  const base = host.endsWith("/") ? host : `${host}/`;

  async function request(pathname, params = {}) {
    const url = new URL(pathname, base);
    for (const [name, value] of Object.entries(params)) {
      if (value !== undefined && value !== "") url.searchParams.set(name, String(value));
    }
    const headers = { accept: "application/json" };
    if (token) headers.authorization = `Basic ${Buffer.from(`${token}:`).toString("base64")}`;
    const response = await fetchImpl(url, { headers });
    const body = await response.text();
    if (!response.ok) {
      throw new SonarError(`SonarQube ${pathname} answered ${response.status}: ${body.slice(0, 200)}`, response.status);
    }
    try {
      return JSON.parse(body);
    } catch {
      throw new SonarError(`SonarQube ${pathname} did not answer with JSON`, response.status);
    }
  }

  return {
    projectKey,
    host: base,
    /** Every unresolved bug and code smell, most severe first. */
    async listIssues({ pageSize = 100 } = {}) {
      const payload = await request("api/issues/search", {
        componentKeys: projectKey,
        resolved: "false",
        types: "BUG,CODE_SMELL",
        statuses: "OPEN,CONFIRMED",
        ps: pageSize,
        p: 1,
        s: "FILE_LINE"
      });
      const issues = (payload.issues ?? []).map(normaliseIssue);
      issues.sort((left, right) => {
        const bySeverity = severityRank(left.severity) - severityRank(right.severity);
        if (bySeverity !== 0) return bySeverity;
        if (left.path !== right.path) return left.path < right.path ? -1 : 1;
        return (left.line ?? 0) - (right.line ?? 0);
      });
      return { total: payload.total ?? issues.length, issues };
    },
    /** Whether one issue is still open. Undefined when SonarQube does not know the key. */
    async isIssueOpen(issueKey) {
      const open = await request("api/issues/search", { issues: issueKey, resolved: "false", ps: 10, p: 1 });
      if ((open.issues ?? []).some((issue) => issue.key === issueKey)) return true;
      const known = await request("api/issues/search", { issues: issueKey, ps: 10, p: 1 });
      return (known.issues ?? []).length > 0 ? false : undefined;
    },
    async gate() {
      const payload = await request("api/qualitygates/project_status", { projectKey });
      const status = payload.projectStatus ?? {};
      return {
        status: status.status ?? "UNKNOWN",
        conditions: (status.conditions ?? []).map((condition) => ({
          metric: condition.metricKey,
          status: condition.status,
          actual: condition.actualValue,
          threshold: condition.errorThreshold
        }))
      };
    },
    /** The date of the newest analysis, or undefined when the project has none. */
    async lastAnalysis() {
      const payload = await request("api/project_analyses/search", { project: projectKey, ps: 1, p: 1 });
      const newest = (payload.analyses ?? [])[0];
      if (newest === undefined) return undefined;
      return { date: newest.date, revision: newest.revision };
    }
  };
}
