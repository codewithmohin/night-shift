# Night Shift

A crew of AI agents that takes the boring job nobody wants: **cleaning up a codebase's SonarQube
issues overnight**. You start it, go to sleep, and wake up to a morning report of what was fixed,
what failed and what needs you.

- The agents are **Omega** agents (Future AGI), in a workflow that checkpoints every step.
- Every code change is written by **Tirion** (Sonar's coding agent), run headlessly.
- Nothing is kept unless the project's own checks pass and **SonarQube** confirms the issue is gone.
- The crew **never pushes to `main`**. Each night is one branch, `crew/night-<timestamp>`, and one
  pull request at the end, for you to merge in the morning.
- Kill the process at 3 AM and start it again: it continues the cycle it was in, without repeating
  the work it had already finished, and without opening a second pull request.

Built for the [Night Shift hackathon](https://www.wemakedevs.org/hackathons/nightshift).

## The chore

`sample-app/` is a small support-desk library written in an old style. SonarQube reports 18 real
issues in it: a sort with no compare function, a loop that can never finish, `NaN` comparisons, an
extra argument in a call, a duplicated `if` condition, a `reduce` with no initial value, and more.
It is the crew's queue. Fix all 18 and the project's quality gate goes from red to green.

You can point the crew at any repository instead: see `night-shift.config.json`.

## The crew

| Role | Who | What it does |
| --- | --- | --- |
| Triage | Omega agent | Reads the open SonarQube issues and picks the one this cycle should fix, with a reason. |
| Fixer | Omega agent | Decides the smallest safe change and writes the work order for the coding agent. |
| Tirion | Sonar's coding agent, headless | Reads the work order on stdin, edits the file, runs the checks. |
| Checker | Omega tool | Runs the project's own checks. A change that fails them is thrown away. |
| Publisher | Omega tool | Commits on the night's branch, pushes that branch, opens the night's pull request straight away, and confirms the fix from that pull request's own SonarQube analysis. |
| Closer | Omega tool | At the end of the night: reuses the pull request the night opened, reads its own quality gate, and merges it only with `--merge` and a green gate. |
| Scribe | Omega agent | Writes the line that goes into the morning report. |

## How one cycle works

```
input ─▶ scan ─▶ triage ─▶ fixer ─▶ apply_fix ─▶ verify ─▶ publish ─▶ scribe ─▶ record
         │        │         │         │            │          │          │         │
         └─ SonarQube API    └─ work    └─ Tirion   └─ npm run  └─ commit, └─ report  └─ state
            open issues         order      edits       check       push the   line       + journal
                                                                    branch,
                                                                    open the
                                                                    pull request,
                                                                    read its gate
```

Then, once, at the end of the night:

```
push the branch ─▶ reuse the night's one pull request ─▶ read its own gate ─▶ merge only with --merge
```

Every arrow is a superstep, and Omega writes a checkpoint to disk after each one
(`runs/<night>/checkpoint-<project>.json`). That is what makes the pull-the-plug test work: a
process killed during `apply_fix` resumes at `apply_fix`, with the scan and the Triage decision
already on disk and not repeated.

## The night's branch and its pull request

- **One branch per night.** The first thing the crew does is create `crew/night-<timestamp>` from
  `main`. Every fix commit of that night goes there. The crew has no code path that pushes to `main`:
  `git push` always names the night's branch.
- **One pull request, opened as soon as the first fix is pushed.** A pushed fix is only confirmed by
  a SonarQube analysis, and SonarQube Cloud with automatic analysis analyses `main` and pull
  requests, never a branch the crew invents. So the crew opens the pull request to `main` through the
  GitHub API right after the push, and every later fix joins the same pull request. Its title and
  body list the fixes and their commit SHAs as they stood when it was opened; the morning report has
  the rest.
- **It reads the pull request's own analysis.** The crew asks SonarQube for the gate of that pull
  request (`project_status?pullRequest=<n>`) and waits for it to settle. A pull request that has not
  been analysed yet is pending, not a failure. If the gate is not OK, the fix is not confirmed, the
  crew does not merge, and the morning report says so.
- **By default it merges nothing.** The pull request is left open for you. Add `--merge` and the crew
  merges it itself, but only when the pull request gate is OK.
- **A restart never makes a second one.** The branch name and the pull request number live in
  `runs/<night>/state.json`, and the crew also looks the branch up on GitHub before opening anything,
  so a process killed between the push and the pull request picks the same work up again.

## Why the work can be trusted

- **The fix is not accepted on the agent's word.** A change counts as fixed only if the project's
  checks pass *and* the gate of the night's pull request comes back OK. A gate that is not OK leaves
  the fix on the branch, marked unconfirmed, with the reason in the morning report. `main` is never
  the thing being confirmed: the crew does not push there.
- **Every step is written down before the next one starts**: the scan, the work order, Tirion's
  answer, the checks, the commit, the outcome. A resumed cycle reuses those files instead of doing
  the work twice.
- **One issue per cycle, one small edit.** The Fixer is told to keep behaviour for everything the
  tests already cover, and never to touch tests.
- **The night's memory is a file.** `runs/<night>/state.json` records every issue already tried, so
  the same issue is never attempted twice in one night.
- **It says what went wrong.** The morning report lists the failures, the reverts and the errors
  instead of only the wins.

## Durability, in Omega's terms

- `defineWorkflow` + `AgentWorkflowRunner` run the cycle; `agentStep` and `toolStep` are the steps.
- `onEvent` catches `workflow.checkpointed` and writes each checkpoint to disk before the next
  superstep starts (the same pattern as Omega's cookbook 39, crash-safe workflow).
- `runner.resume(workflow, { input }, { checkpoint })` continues a killed cycle.
- The crew runs with `journal: false` on purpose. Omega's tool journal refuses to re-run a tool whose
  effect is unknown, which would stall a resumed cycle; Night Shift's tools are idempotent instead,
  because each one writes its result into the cycle folder and returns it again rather than repeating
  the work.

## What is in the repository

```
crew/           the agents, the workflow, the tools, the night loop, the report
sample-app/     the legacy module the crew cleans up (the queue), with its own tests
selftest/       96 tests, no API key needed
scripts/        reset: the escape hatch
runs/           every night's log, checkpoints, journal and morning report
```

## Setup

Node.js 22.18 or later, and Tirion installed (`curl -fsSL https://raw.githubusercontent.com/tirioncode/tirion/main/install.sh | sh`).

```bash
npm install
cp .env.example .env      # then fill SONAR_TOKEN; OMEGA_LIVE_MODEL is optional
npm test                  # 93 tests, no key needed
```

`.env`:

| Variable | What it is |
| --- | --- |
| `SONAR_TOKEN` | A SonarQube Cloud token with Browse rights on the project. |
| `SONAR_PROJECT_KEY` | The project key, e.g. `codewithmohin_night-shift`. |
| `SONAR_HOST_URL` | `https://sonarcloud.io` for SonarQube Cloud. |
| `OMEGA_LIVE_MODEL` | The model the agents think with, e.g. `openai:gpt-4o-mini`. Empty runs the deterministic offline model. |
| `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` | The key for that model. |
| `TIRION_BIN` | The Tirion binary; `tirion` when it is on your PATH. |
| `GITHUB_TOKEN` | Pushes the night's branch and opens the pull request. Fine-grained: Contents and Pull requests "Read and write" on this repo. Classic: the `repo` scope. |
| `GITHUB_REPOSITORY` | `owner/repo`, only when the git remote is not a github.com URL. |
| `GIT_PUSH` | `1` pushes each fix to the night's branch so SonarQube re-analyses it; `0` keeps everything local and opens no pull request. |

## Run a night

```bash
npm run once                                  # one cycle: the safe first run
npm run crew -- --hours 6 --interval 600      # the night: six hours, a cycle every ten minutes
npm run crew -- --hours 6 --merge             # the night, and merge the pull request if its gate is OK
tail -f runs/*/night-shift.log                # watch it
npm run report                                # the newest morning report
```

Flags: `--hours`, `--interval` (seconds), `--once`, `--merge`, `--no-push`, `--target DIR`, `--quiet`,
`--allow-dirty`, `--help`.

## The morning report

`runs/<night>/morning-report.md` says what was fixed (with the commit), what was committed but not
confirmed, what did not land and why, what needs a person, and the gate's status now. It also names
the night's pull request: its number, its URL, its own quality gate, and whether it was merged.

Under "Needs you" it says the one thing you have to do:

```
- Merge pull request #7 when you are happy with it: https://github.com/you/repo/pull/7
```

## What you do in the GitHub repo, once

Two things, and then it runs by itself.

1. **Let the token open pull requests.** Settings -> Developer settings -> Personal access tokens.
   Fine-grained token for this repository with **Contents: Read and write** and
   **Pull requests: Read and write**, or a classic token with the **repo** scope. Put it in `.env` as
   `GITHUB_TOKEN`.
2. **Protect `main`** (optional, and it is the belt to the crew's braces). Settings -> Branches -> add
   a rule for `main` with "Require a pull request before merging". The crew never pushes to `main`
   anyway; this makes that true for every other tool too.

## Tests

```bash
npm test          # 93 tests: the crew, its pull requests, and the sample app
npm run check     # only the sample app's tests, what the crew runs on every fix
```

The selftests run a whole cycle against a SonarQube stand-in, a GitHub stand-in and a Tirion
stand-in: they kill a cycle with `SIGKILL` in the middle of a fix and check that the next process
resumes without scanning again, that a finished issue is not attempted twice, that a night commits
only to its branch and opens exactly one pull request, that a red pull request gate blocks the merge,
that `--merge` off leaves the pull request open, that a restart reuses the pull request it already
opened, and that a token without the pull request permission fails in one line with the branch still
pushed. No key, no network, no Tirion needed.

## Honest limits

- It fixes what SonarQube reports in the paths it is given. It does not go looking for problems.
- One issue per cycle, and the change has to be small. A structural issue (a function that is too
  complex, say) is a job for a person.
- Without a model key the agents run on a deterministic offline model: the crew, its checkpoints and
  its gates are real, the thinking is a template.
- The crew confirms a fix against the **pull request's** analysis, because `main` never changes and
  SonarQube Cloud with automatic analysis does not analyse the night's branch at all. If the pull
  request analysis never appears, the fix shows as "committed, waiting for SonarQube" and the report
  says the analysis did not arrive in time.
- A later push to the same pull request can be read against the analysis of the commit before it:
  SonarQube answers the pull request gate with the newest analysis it has finished. The morning
  report's per-fix line is the place to check.
- A SonarQube analysis takes a minute or two, so a cycle is not instant. The crew waits for it.

## License

MIT. See `LICENSE`.


AI tools used

- Tirion (Sonar): every code change the crew makes.
- Omega (Future AGI): the agent workflow, its steps and its checkpoints.
- The language model the agents think with, set in OMEGA_LIVE_MODEL.
- An AI coding assistant (Instinct) wrote this project's code with me, from my direction.
