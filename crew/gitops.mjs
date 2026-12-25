/**
 * The git operations the crew needs, each with a fixed argument list. Commit messages travel in
 * a file (`git commit -F`), never on the command line.
 */
import { runCommand } from "./exec.mjs";

export function createGit({ dir, env = {} }) {
  const git = (args, timeoutMs = 60_000) => runCommand({ command: "git", args, cwd: dir, timeoutMs, env });

  const api = {
    /** False when there is no repository here at all: the crew needs one to commit its fixes. */
    async isRepo() {
      const run = await git(["rev-parse", "--git-dir"]);
      return run.code === 0;
    },
    async head() {
      const run = await git(["rev-parse", "--short", "HEAD"]);
      return run.code === 0 ? run.stdout.trim() : undefined;
    },
    /** One entry per changed path, without the two status letters. */
    async statusLines() {
      const run = await git(["status", "--porcelain"]);
      return run.stdout
        .split("\n")
        .filter((line) => line.trim() !== "")
        .map((line) => {
          const match = /^..\s(.+)$/.exec(line);
          return match === null ? line.trim() : match[1].replaceAll('"', "");
        });
    },
    async status() {
      return (await api.statusLines()).join("\n");
    },
    async isClean() {
      return (await api.statusLines()).length === 0;
    },
    /** True when nothing outside `prefixes` is uncommitted: the crew's own run folder never blocks a restart. */
    async isCleanExcept(prefixes = []) {
      const paths = await api.statusLines();
      const relevant = paths.filter(
        (path) => prefixes.some((prefix) => path === prefix || path.startsWith(`${prefix}/`)) === false
      );
      return relevant.length === 0;
    },
    /** Stage the configured paths, or everything when none are given. */
    async stage(paths) {
      const args = paths.length === 0 ? ["add", "-A"] : ["add", "-A", "--", ...paths];
      return git(args);
    },
    async commit(messageFile) {
      const run = await git(["commit", "-F", messageFile, "--no-verify"]);
      return { ok: run.code === 0, stdout: run.stdout, stderr: run.stderr, sha: await api.head() };
    },
    /** The branch HEAD is on, or "HEAD" when the checkout is detached. */
    async currentBranch() {
      const run = await git(["rev-parse", "--abbrev-ref", "HEAD"]);
      return run.code === 0 ? run.stdout.trim() : undefined;
    },
    async branchExists(branch) {
      const run = await git(["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]);
      return run.code === 0;
    },
    /** Work on this branch: check out the one the night already has, or start it from HEAD. */
    async ensureBranch(branch) {
      if (await api.branchExists(branch)) {
        const run = await git(["checkout", branch]);
        return { ok: run.code === 0, created: false, stderr: run.stderr };
      }
      const run = await git(["checkout", "-b", branch]);
      return { ok: run.code === 0, created: run.code === 0, stderr: run.stderr };
    },
    /** The commits on HEAD that `base` does not have, newest first. */
    async commitsSince(base) {
      const run = await git(["log", "--pretty=format:%H%x09%s", `${base}..HEAD`]);
      if (run.code !== 0) return [];
      return run.stdout
        .split("\n")
        .filter((line) => line.trim() !== "")
        .map((line) => {
          const [full, ...subject] = line.split("\t");
          return { sha: full.slice(0, 7), full, subject: subject.join("\t") };
        });
    },
    async remoteUrl() {
      const run = await git(["remote", "get-url", "origin"]);
      return run.code === 0 ? run.stdout.trim() : undefined;
    },
    /** Push HEAD to a branch on the remote. The crew never names the base branch here. */
    async push({ remote = "origin", branch } = {}) {
      const args = branch === undefined || branch === null ? ["push", remote, "HEAD"] : ["push", remote, `HEAD:refs/heads/${branch}`];
      const run = await git(args, 180_000);
      return { ok: run.code === 0, stdout: run.stdout, stderr: run.stderr };
    },
    /** Undo the last commit, keeping nothing: the crew's own escape hatch on a branch it owns. */
    async revertHead() {
      const run = await git(["revert", "--no-edit", "HEAD"], 120_000);
      return { ok: run.code === 0, stdout: run.stdout, stderr: run.stderr };
    },
    /** Throw away every uncommitted change: only used on a tree the crew itself made dirty. */
    async resetHard() {
      const run = await git(["reset", "--hard", "HEAD"], 120_000);
      return { ok: run.code === 0, stdout: run.stdout, stderr: run.stderr };
    },
    async diffStat() {
      const run = await git(["diff", "--stat", "HEAD"]);
      return run.stdout.trim();
    }
  };
  return api;
}
