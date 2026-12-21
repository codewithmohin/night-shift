# Night Shift: open the pull request first, then read its gate

Base: `main` at `f2c7a81`. The SonarQube gate, its configuration, `sonar-project.properties` and both
sample apps are untouched.

- `night-shift-pr-gate-patch.zip` is only the changed files, plus this note.

## The bug

The crew pushed a fix, then waited for SonarQube to analyse the night's **branch**. That analysis
never exists. SonarQube Cloud with automatic analysis analyses the main branch and pull requests,
never an arbitrary branch, so every fix sat in a loop of

```
sonar ... 404 Component 'codewithmohin_night-shift' on branch 'crew/night-2026-12-21T05-28-34' not found
```

until the wait ran out, and was then recorded as "committed, waiting for SonarQube" even when the fix
was good.

## What the night does now

1. Commit the fix on the night's branch and push it. Unchanged.
2. Open the night's pull request **straight away**, with the title and body as already built. The
   second fix of the night, and every one after it, pushes to the same branch and joins that same
   pull request; a restart finds it instead of making a second one.
3. Poll the pull request's own analysis:
   `api/qualitygates/project_status?projectKey=<key>&pullRequest=<number>`.
4. A pull request that has not been analysed yet answers 404. That is **pending**: keep polling.
5. Gate `OK`: the fix is confirmed and the issue is retired for the night. Gate `ERROR` or `WARN`:
   the fix is **not** confirmed, it stays on the branch, and the morning report says why in one line.
   No analysis before the wait runs out: not confirmed, and the report says that in one line.
6. End of the night: the same pull request is reused, its gate is read once more, and it is merged
   only with `--merge` and a gate that is OK.
7. No branch analysis is polled anywhere any more. `waitForSonar` is gone.

Two consequences worth knowing:

- A fix is no longer reverted when SonarQube still reports the issue. With automatic analysis there is
  no branch to ask, and a pull request gate that is not OK can be red for reasons other than this
  one commit. The fix stays on the branch, marked unconfirmed, with the gate in the report.
- Without `GITHUB_TOKEN` no pull request can be opened, so nothing can confirm a fix: it is recorded
  as unconfirmed with that reason, and the branch is still pushed.

## Files

| File | What changed |
| --- | --- |
| `crew/tools.mjs` | `publish` pushes, then calls `confirmOnPullRequest`. New `confirmOnPullRequest`: opens the pull request, then reads the pull request gate. `waitForSonar` (the branch poll) is deleted. |
| `crew/publish.mjs` | The end of the night no longer reads a gate for the night's branch before opening the pull request; it reuses the pull request the cycle opened. The body says where the gate comes from instead of claiming a branch gate. |
| `crew/cycle.mjs` | Hands the GitHub client to the cycle's tools. |
| `crew/night.mjs` | Hands the GitHub client to each cycle. |
| `crew/report.mjs` | "Committed, not confirmed" and "Needs you" now name the pull request's analysis, not the branch's. |
| `crew/gitops.mjs` | One comment: `revertHead` is no longer called by the SonarQube verdict. |
| `selftest/helpers.mjs` | Both stand-ins can record a shared order of calls (`pr-create`, `pr-gate`); the SonarQube stand-in counts gate reads that name a branch. |
| `selftest/publish.test.mjs` | New test: the pull request is opened before the first gate is read, and no branch is analysed or gate-read. The body test drops the branch-gate line. |
| `selftest/cycle.test.mjs` | The whole-cycle test now gives the cycle a GitHub stand-in with a green pull request gate, and checks the cycle opened the pull request and never polled a branch analysis. |
| `selftest/resume.test.mjs` | The "finished cycle is not repeated" test confirms through the pull request gate, and checks both cycles share one pull request. |
| `README.md`, `RUN-GUIDE.md` | The flow, the trusted-work section and the troubleshooting row now describe the pull request analysis. |

## Tests

96 tests: **94 pass, 2 fail**. The two failures are the same two that fail on `f2c7a81` before this
patch, and they are the demo fixture, not this change:

- `a form field has text only when it contains non-whitespace text` — `sample-app-2/extra.js` has the
  seeded `typeof value === "String"` (S4125) the crew is meant to fix.
- `the sample app's own tests pass, so the crew starts from a green baseline` — the same failing
  sample-app test, seen from the selftest guard.

Every other test that passed on `f2c7a81` still passes. Two new tests: the pull request is opened
before the first gate read and no branch is analysed; and a pull request whose analysis never appears
leaves the fix unconfirmed, with the reason in one line in the morning report.

## Caveats

- The pull request title and body are written when it is opened, so they name the commits of the
  first fix. Later fixes of the same night are on the branch and in the pull request, and the morning
  report has all of them.
- A later push to the same pull request can be read against the analysis of the commit before it:
  SonarQube answers the pull request gate with the newest analysis it has finished. Nothing here
  fakes freshness, and the per-fix line in the report is where to check.
