# Night Shift v5: the crew never pushes to main

Base: `main` at `787e2f0` (the head at the time of writing; `130c0f2` and every later commit work
too). The SonarQube gate, its configuration and `sonar-project.properties` are untouched, and so is
every sample app.

- `night-shift-pr.zip` is the whole project on that base.
- `night-shift-pr-patch.zip` is only the changed and added files, 21 files, plus this note. It
  applies to `787e2f0` and to any newer `main`, because it touches no file the crew writes at night
  (`runs/` is not in either zip).

## What the night does now

1. Before the first cycle the crew creates one branch, `crew/night-<timestamp>`, from the base
   branch, and records it in `runs/<night>/state.json`.
2. Every fix commit is pushed with `git push origin HEAD:refs/heads/crew/night-<timestamp>`. There is
   no code path left that pushes to `main`: the publish tool, the revert after a rejected fix, and
   the end of the night all name the branch.
3. Each fix is confirmed against the **branch's** SonarQube analysis, not `main`'s, because `main`
   does not change any more. A fix that the branch analysis still reports is reverted, as before.
4. At the end of the night the crew pushes the branch once more and opens **one** pull request to the
   base branch through the GitHub API. The title is `Night Shift: N fix(es) from <night>`; the body
   lists the branch, the gate it read, the fixes as a table (issue, rule, file, commit, outcome) and
   every commit SHA with its subject.
5. It then reads the **pull request's own** quality gate from SonarQube
   (`api/qualitygates/project_status?pullRequest=<n>`) and polls until the gate settles or the wait
   runs out (`sonar.prAnalysisTimeoutSeconds`, 600s in the config).
6. Default: the pull request stays open. The morning report gets a "Needs you" line:
   `Merge pull request #7 when you are happy with it: https://github.com/.../pull/7`, and if the pull
   request gate is not OK it says that too, in the same list.
7. `--merge` merges the pull request, but only when its gate is OK. Off by default.

## Crash safety

- **Branch:** the branch name lives in the state file, so a restart checks out the same branch
  instead of making a new one (`git checkout`, not `git checkout -b`).
- **Pull request:** before opening anything the crew asks GitHub for a pull request whose head is the
  night's branch, open or merged. If one exists it is reused, and its number is written to the state.
  A 422 "already exists" (the other process won the race) is answered the same way.
- **Merge:** the pull request is read back before merging. If it is already merged, nothing happens.
  The merge pins the head SHA, so a newer push cannot be merged unseen.
- A process killed after the push, after the pull request, or after the merge leaves enough behind
  for the next start to continue: the branch, the pull request on GitHub, and the state file.

## A token that cannot open pull requests

The GitHub client turns a 403 or 404 on `POST /repos/{owner}/{repo}/pulls` into one line:

```
github: the token cannot open pull requests: it needs the "Pull requests: write" permission (fine-grained token) or the "repo" scope (classic token). GitHub said: Resource not accessible by personal access token
```

That line goes to the log, to the journal and to the morning report's "Needs you". The branch is
pushed before the pull request is attempted, and nothing reverts it, so the work is not lost.

## Files

| File | What changed |
| --- | --- |
| `crew/branch.mjs` | New. The branch name of a night, and which branch the pull request goes into. |
| `crew/github.mjs` | New. The GitHub REST calls: find, open, read and merge a pull request; the permission message. |
| `crew/publish.mjs` | New. The end of the night: push the branch, open the pull request, poll its gate, merge only with `--merge`, and never throw. |
| `crew/gitops.mjs` | `currentBranch`, `branchExists`, `ensureBranch`, `commitsSince`, `remoteUrl`; `push` always names the branch. |
| `crew/sonar.mjs` | `branch` on `listIssues`, `isIssueOpen`, `gate` and `lastAnalysis`; `pullRequestGate(number)`. |
| `crew/state.mjs` | `branch`, `baseBranch`, `pullRequest` and `merged` in the night's state, with setters. Older state files read fine. |
| `crew/night-id.mjs` | A night whose deadline has passed is not resumed: it cannot work, so the next start opens a new one. A night that is still running is picked up exactly as before. |
| `crew/settings.mjs` | `--merge` / `--no-merge`, the `github` block (`GITHUB_TOKEN`, `GITHUB_REPOSITORY`, `GITHUB_API_URL`, `mergeMethod`), `sonar.prAnalysisTimeoutSeconds`. |
| `crew/tools.mjs` | `publish` pushes the branch, and `waitForSonar` asks about that branch. |
| `crew/night.mjs` | Runs the publishing step after the last cycle, and hands its result to the report. |
| `crew/run.mjs` | Creates the night's branch after the preflight checks, builds the GitHub client, logs the pull request at the end. |
| `crew/report.mjs` | A "Pull request" section and the "Needs you" lines for it. |
| `selftest/helpers.mjs` | A GitHub stand-in, and a pull request gate on the SonarQube stand-in. |
| `selftest/publish.test.mjs` | New. The tests below. |
| `selftest/cli.test.mjs` | The resume test covers the night whose deadline has passed. |
| `selftest/sample-app.test.mjs` | The ten-defect guard now pins the ten fixes (see the first caveat). |
| `README.md`, `RUN-GUIDE.md`, `.env.example`, `night-shift.config.json` | The new flow in plain words, the token, and `--merge`. |

## Tests: 93 pass, 0 fail

Eleven new ones, one per thing that could go wrong:

- a night's branch is named after the night, and is safe as a git ref;
- a restart checks out the branch it already made instead of making a second one;
- the pull request body lists the fixes, their commit SHAs and the gate;
- `--merge` off leaves the pull request open;
- a pull request gate that is not OK blocks the merge even with `--merge` on;
- `--merge` on with an OK gate merges it, and a second run does not merge it twice;
- a restart finds the pull request the last run opened instead of making a second one;
- a token that cannot open pull requests fails in one line and leaves the branch pushed;
- a night with nothing on its branch opens no pull request;
- a whole night commits to its branch, never to the base branch, and opens one pull request.

The 82 tests that were already there still pass, unchanged, except the guard noted below.

## Two caveats worth knowing

**`main` was red before this patch.** One test failed on `787e2f0`:
`selftest/sample-app.test.mjs` asserted that the ten `sample-app-2` defects are still in the code, and
the crew's own commits that night fixed them. The guard now pins the ten fixes and fails if a defect
comes back, which is the same guard pointing the other way. Without this, "keep all existing tests
passing" was not possible.

**Fixes are confirmed on the branch, not on `main`.** SonarQube Cloud analyses branches and pull
requests automatically for public projects, which is what the pull request gate needs. If a plan does
not analyse the night's branch, every fix shows as "committed, waiting for SonarQube" and the pull
request gate stays UNKNOWN; nothing is lost and nothing is reverted wrongly, but the report says so.

**Still there from v4, unchanged:** when SonarQube still reports an issue after a pushed fix, the
revert commit also removes that cycle's `runs/` evidence, so the report says "idle" where it should
say "reverted". It is still outside this change; the fix is to stop committing `runs/` inside the fix
commit.
