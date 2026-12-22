/**
 * The GitHub REST calls the crew needs to publish a night: find the pull request of the night's
 * branch, open it when there is none, read it back, and merge it when the crew is allowed to.
 *
 * The token comes from GITHUB_TOKEN (or GH_TOKEN). The repository is read from the git remote or
 * from GITHUB_REPOSITORY. A token that cannot open pull requests is reported as exactly that, in
 * one line that names the permission, instead of a bare status code.
 */

const PULL_PERMISSION =
  'the token cannot open pull requests: it needs the "Pull requests: write" permission (fine-grained token) or the "repo" scope (classic token)';

export class GitHubError extends Error {
  constructor(message, status, code, detail) {
    super(message);
    this.name = "GitHubError";
    this.status = status;
    this.code = code;
    // GitHub's own words, kept apart from ours so a caller can quote them without parsing a string.
    this.detail = detail;
  }
}

/** `https://github.com/owner/repo.git` or `git@github.com:owner/repo.git` -> `owner/repo`. */
export function repoFromRemote(url) {
  const match = /github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?$/.exec(String(url ?? "").trim());
  return match === null ? undefined : `${match[1]}/${match[2]}`;
}

/** One line, so a failure reads the same in the log and in the morning report. */
export function oneLine(error) {
  return String(error?.message ?? error).split("\n")[0].trim();
}

function normalisePull(pull) {
  return {
    number: pull.number,
    url: pull.html_url,
    state: pull.state,
    merged: pull.merged === true || typeof pull.merged_at === "string",
    mergeCommitSha: pull.merge_commit_sha ?? undefined,
    headSha: pull.head?.sha,
    headRef: pull.head?.ref,
    baseRef: pull.base?.ref
  };
}

/**
 * @param {{token?: string, repo?: string, apiBase?: string, fetchImpl?: typeof fetch}} options
 */
export function createGitHub(options) {
  const { token, repo, apiBase = "https://api.github.com", fetchImpl = fetch } = options;
  const enabled = typeof token === "string" && token !== "" && typeof repo === "string" && repo !== "";
  let base = apiBase;
  while (base.endsWith("/")) {
    base = base.slice(0, -1);
  }
  const apiOrigin = new URL(base).origin;

  /**
   * The only place a request URL is built. The path must be plain URL characters, must not contain
   * a parent segment, and the finished URL must still point at the API host. Anything else throws
   * instead of being sent, so no caller can steer a request somewhere else.
   */
  function requestUrl(pathname) {
    const raw = String(pathname ?? "");
    const allowed = /^\/[A-Za-z0-9._~\-/%?=&:+,]*$/.test(raw);
    if (allowed === false || raw.includes("..")) {
      throw new GitHubError(`github: refused an unsafe API path: ${raw.slice(0, 80)}`, 0, "unsafe-path", "unsafe path");
    }
    const url = new URL(`${base}${raw}`);
    if (url.origin !== apiOrigin) {
      throw new GitHubError("github: refused a request outside the API host", 0, "unsafe-path", "unsafe path");
    }
    return url.toString();
  }

  async function request(method, pathname, payload) {
    const headers = {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${token}`,
      "x-github-api-version": "2022-11-28"
    };
    const init = { method, headers };
    if (payload !== undefined) {
      headers["content-type"] = "application/json";
      init.body = JSON.stringify(payload);
    }

    const response = await fetchImpl(requestUrl(pathname), init);
    const text = await response.text();
    let body;
    try {
      body = text === "" ? {} : JSON.parse(text);
    } catch {
      body = { message: text.slice(0, 200) };
    }
    if (response.ok === false) {
      const detail = typeof body.message === "string" ? body.message : `GitHub answered ${response.status}`;
      const code = response.status === 422 ? "unprocessable" : "failed";
      throw new GitHubError(`github ${method} ${pathname} answered ${response.status}: ${detail}`, response.status, code, detail);
    }
    return body;
  }

  const api = {
    enabled,
    repo,
    /** The pull request this branch already has, open or merged. Undefined when there is none. */
    async findPullRequest({ head, base: baseRef }) {
      const owner = String(repo).split("/")[0];
      const query = new URLSearchParams({ state: "all", head: `${owner}:${head}`, base: baseRef, per_page: "10" });
      const list = await request("GET", `/repos/${repo}/pulls?${query.toString()}`);
      const found = (Array.isArray(list) ? list : []).find((pull) => pull.head?.ref === head);
      return found === undefined ? undefined : normalisePull(found);
    },
    /** Open one pull request. A token without the pull request permission fails in one line. */
    async createPullRequest({ head, base: baseRef, title, body }) {
      try {
        const created = await request("POST", `/repos/${repo}/pulls`, { head, base: baseRef, title, body, draft: false });
        return normalisePull(created);
      } catch (error) {
        if (error instanceof GitHubError && (error.status === 403 || error.status === 404)) {
          const said = error.detail ?? `GitHub answered ${error.status}`;
          throw new GitHubError(`github: ${PULL_PERMISSION}. GitHub said: ${said}`, error.status, "permission", said);
        }
        throw error;
      }
    },
    async getPullRequest(number) {
      return normalisePull(await request("GET", `/repos/${repo}/pulls/${number}`));
    },
    /** Merge one pull request. The head sha is pinned, so a newer push cannot be merged unseen. */
    async mergePullRequest(number, merge) {
      const { sha, method = "merge" } = merge;
      const result = await request("PUT", `/repos/${repo}/pulls/${number}/merge`, { sha, merge_method: method });
      if (result.merged !== true) {
        throw new GitHubError(`github: pull request #${number} was not merged: ${result.message ?? "no reason given"}`, 0, "not-merged");
      }
      return { merged: true, sha: result.sha };
    }
  };
  return api;
}
