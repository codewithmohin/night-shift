# Night Shift: the crew joins its own queue

Base: `main` at `0f92e14`, with pull request #1 merged. `sample-app/`, `sample-app-2/`, the SonarQube
gate and `sonar-project.properties` are untouched.

`night-shift-crew-queue-patch.zip` holds only the changed files, plus this note. Nothing in it is a
secret: `.env` is not touched and no token is in here.

## Why the gate on `main` is red

Three open issues sit in the crew's own code:

| Issue | Rule | Where | What SonarQube says |
| --- | --- | --- | --- |
| `javascript:S8786` | code smell, MAJOR | `crew/github.mjs:54` | simplify this regular expression, it can run in super-linear time |
| `jssecurity:S7044` | vulnerability, MAJOR | `crew/github.mjs:67` | API traversal via unsanitized user input |
| `jssecurity:S8476` | vulnerability, MINOR | `crew/github.mjs:67` | client-side request forgery via unsanitized user input |

The two vulnerabilities are what hold `new_security_rating` at C, and that is one of the two failed
gate conditions. The other, reliability, was the `S4125` bug in `sample-app-2/extra.js`, which pull
request #1 fixes.

The crew could never reach any of the three, for two separate reasons:

1. No project in `night-shift.config.json` listed `crew/` in `includePaths`, so `scan` dropped every
   issue there as out of scope.
2. `crew/sonar.mjs` asked SonarQube only for `types=BUG,CODE_SMELL`. The two security issues are
   type `VULNERABILITY`, so they were never returned at all, whatever the scope.

## What changed

- **A third project, `crew`.** `includePaths: ["crew/"]`, and its check is `npm test` with a 900 s
  timeout, because a change to the crew has to be checked by the crew's own tests, not only by the
  sample app's. The other two projects keep `npm run check`.
- **Vulnerabilities are on the queue.** `listIssues` now asks for `BUG,VULNERABILITY,CODE_SMELL`.
- **The work order Tirion receives** now says `npm test` instead of `npm run check`.
- **One selftest entry retired.** `selftest/sample-app.test.mjs` guarded the seeded `S4125` fixture in
  `sample-app-2/extra.js` as "still present". Pull request #1 fixed it, so that guard is gone: 5
  guarded defects instead of 6. Without this, `npm test` stays red after the merge and every crew fix
  would be thrown away by its own check.

## Files

| File | What changed |
| --- | --- |
| `night-shift.config.json` | Adds the `crew` project: `includePaths: ["crew/"]`, checks `npm test`, 900 s. |
| `crew/sonar.mjs` | `types: "BUG,VULNERABILITY,CODE_SMELL"`, and the comment that says so. |
| `crew/agents.mjs` | The work order's check line: `npm test`. |
| `selftest/sample-app.test.mjs` | The `extra.js` S4125 fixture is no longer guarded as present; count 6 to 5. |

## Apply, in this order

Run all of it in WSL (Ubuntu), in the project folder. Steps 1 and 2 are the order that matters: the
planted `sample-app-2` bug goes first, because while it is on `main` the sample app's own test fails
and the crew would throw away every fix it makes.

### 1. Merge the open pull request, on GitHub

Open `https://github.com/codewithmohin/night-shift/pull/1` and press **Merge pull request**.
Its own SonarQube gate is OK, and it fixes the planted `S4125` bug.

Then, in WSL:

```bash
cd ~/night-shift-omega/my-night-shift
git checkout main
git pull
npm test
```

What you should see: `# tests 96`, `# pass 95`, `# fail 1`, and the failing test is
`every tracked sample-app defect is still present` with `javascript:S4125 is missing from
sample-app-2/extra.js`. That is expected: that test guarded the planted bug, and the merge removed
the bug. The next step updates it.

### 2. Put the patch on top

```bash
cd ~/night-shift-omega/my-night-shift
unzip -o ~/night-shift-crew-queue-patch.zip
git status --short
npm test
```

What you should see: four modified files (`crew/agents.mjs`, `crew/sonar.mjs`,
`night-shift.config.json`, `selftest/sample-app.test.mjs`) plus an untracked `CHANGES.md`, and then
`# pass 96`, `# fail 0`.

### 3. Commit and push it yourself

```bash
cd ~/night-shift-omega/my-night-shift
git add -A
git commit -m "night shift: the crew works its own queue, vulnerabilities included"
git push
```

What you should see: the push is accepted. A minute or two later the SonarQube project shows a new
analysis and the gate is still red: the same three `crew/github.mjs` issues, two conditions failed.
That is the starting line, not a mistake.

### 4. The night that fixes them

```bash
cd ~/night-shift-omega/my-night-shift
npm run crew -- --hours 1 --interval 300
```

What you should see, in this order:

```
Night Shift <run id>: sample-app, sample-app-2, crew
start ... SonarQube https://sonarcloud.io/ project codewithmohin_night-shift: gate ERROR
branch crew/night-<run id> from main: every fix is committed here, never to main
scan crew: 3 open, 3 in scope, 3 to try, gate ERROR
fix crew: Tirion is working on javascript:S8786 in crew/github.mjs:54
fix crew: Tirion finished in 12s (completed)
check crew: npm test passed
publish crew: pushed <sha> to crew/night-<run id>
sonar pull request #N: waiting for its own analysis (up to 600s)
pull request #N: gate OK
publish crew: fixed <sha> (pull request #N gate is OK)
```

One issue per cycle. Three cycles clear all three. If a cycle says `checks failed, the change is
thrown away`, that issue is retired for the night only: stop the run and start it again to retry it.

Stop it early with **Ctrl+C once** when the third `publish crew: fixed` line appears. It finishes the
step it is in, writes the morning report and stops. You do not have to wait the whole hour.

### 5. Merge the night's pull request

Open `https://github.com/codewithmohin/night-shift/pulls`, open the new pull request, read its own
SonarQube gate, and press **Merge pull request**. Then:

```bash
cd ~/night-shift-omega/my-night-shift
git checkout main
git pull
npm run report
```

What you should see: `https://sonarcloud.io/dashboard?id=codewithmohin_night-shift` reads
**Quality gate status: Passed**, and `npm run report` prints the night's morning report. If it says
`no morning report yet`, name the night: `npm run report -- <run id>`.

## The demo video, screen by screen

One screen capture, about 3 minutes, in this order. Record the run in step 4 above: it is the night
that fixes the crew's own code, so the footage is real work, not a rehearsal.

### Screen 1, the commit history

```bash
cd ~/night-shift-omega/my-night-shift
git log --oneline -20
```

You should see the crew's own commits (`crew: fix ... in crew`), the patch commit, and the merge
commit. Say: "Every change here was written by Tirion and committed by the agents, one issue at a
time, on a branch I merge in the morning."

### Screen 2, the crew at work

```bash
npm run crew -- --hours 1 --interval 300
```

You should see `scan crew: 3 open, 3 in scope, 3 to try`, then `fix crew: Tirion is working on
javascript:S8786 in crew/github.mjs:54`, `check crew: npm test passed`, `publish crew: fixed ...`.
Say: "The crew reads my SonarQube issues, picks one, hands it to Tirion, and checks the change
before it keeps it. I am doing nothing here."

### Screen 3, the power cut

Wait for a `fix crew: Tirion is working on ...` line, then in a second terminal:

```bash
pkill -9 -f "crew/run.mjs"
```

You should see the first terminal stop mid-cycle, with no summary and no report. Say: "Now the plug:
I kill the process in the middle of the job, the way a laptop dies at 3 AM."

### Screen 4, the restart

The same command again, in the same folder:

```bash
npm run crew -- --hours 1 --interval 300
```

You should see `resume night <run id> was still open: continuing at cycle N, deadline ...` and then
the cycle carry on from where it stopped, on the same branch. Say: "It comes back at the same cycle,
with the scan and the decision already on disk, and it does not repeat the work or open a second
pull request."

### Screen 5, GitHub

Open `https://github.com/codewithmohin/night-shift/branches` and then
`https://github.com/codewithmohin/night-shift/pulls`.

You should see the night's branch `crew/night-<run id>` and one open pull request whose body lists
each fix, its rule and its commit. Say: "Each night is one branch and one pull request. Nothing
reaches main until I merge it."

### Screen 6, green gate and morning report

Merge that pull request first, then `git checkout main && git pull`, then open
`https://sonarcloud.io/dashboard?id=codewithmohin_night-shift` and run:

```bash
npm run report
```

You should see **Quality gate status: Passed** on the SonarQube page, and the morning report in the
terminal with what was fixed and what needs you. Say: "In the morning the gate is green, and this is
the report it left me."

---

# Earlier change: open the pull request first, then read its gate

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
