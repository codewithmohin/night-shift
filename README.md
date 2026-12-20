# Night Shift

A crew of AI agents that takes the boring job nobody wants: **cleaning up a codebase's SonarQube
issues overnight**. You start it, go to sleep, and wake up to a morning report of what was fixed,
what failed and what needs you.

- The agents are **Omega** agents (Future AGI), in a workflow that checkpoints every step.
- Every code change is written by **Tirion** (Sonar's coding agent), run headlessly.
- Nothing is kept unless the project's own checks pass and **SonarQube** confirms the issue is gone.
- Kill the process at 3 AM and start it again: it continues the cycle it was in, without repeating
  the work it had already finished.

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
| Publisher | Omega tool | Commits, pushes, waits for SonarQube's analysis, and keeps the change only if the issue is gone. |
| Scribe | Omega agent | Writes the line that goes into the morning report. |

## How one cycle works

```
input ─▶ scan ─▶ triage ─▶ fixer ─▶ apply_fix ─▶ verify ─▶ publish ─▶ scribe ─▶ record
         │        │         │         │            │          │          │         │
         └─ SonarQube API    └─ work    └─ Tirion   └─ npm run  └─ commit, └─ report  └─ state
            open issues         order      edits       check       push,      line       + journal
                                                                    wait for
                                                                    SonarQube
```

Every arrow is a superstep, and Omega writes a checkpoint to disk after each one
(`runs/<night>/checkpoint-<project>.json`). That is what makes the pull-the-plug test work: a
process killed during `apply_fix` resumes at `apply_fix`, with the scan and the Triage decision
already on disk and not repeated.

## Why the work can be trusted

- **The fix is not accepted on the agent's word.** A change is kept only if the project's checks pass
  *and* SonarQube's next analysis no longer reports the issue. If SonarQube still reports it, the
  commit is reverted.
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
selftest/       60 tests, no API key needed
scripts/        reset: the escape hatch
runs/           every night's log, checkpoints, journal and morning report
```

## Setup

Node.js 22.18 or later, and Tirion installed (`curl -fsSL https://raw.githubusercontent.com/tirioncode/tirion/main/install.sh | sh`).

```bash
npm install
cp .env.example .env      # then fill SONAR_TOKEN; OMEGA_LIVE_MODEL is optional
npm test                  # 60 tests, no key needed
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
| `GIT_PUSH` | `1` pushes every confirmed fix so SonarQube re-analyses it; `0` keeps them local. |

## Run a night

```bash
npm run once                                  # one cycle: the safe first run
npm run crew -- --hours 6 --interval 600      # the night: six hours, a cycle every ten minutes
tail -f runs/*/night-shift.log                # watch it
npm run report                                # the newest morning report
```

Flags: `--hours`, `--interval` (seconds), `--once`, `--no-push`, `--target DIR`, `--quiet`,
`--allow-dirty`, `--help`.

## The morning report

`runs/<night>/morning-report.md` says what was fixed (with the commit), what was committed but not
confirmed, what did not land and why, what needs a person, and the gate's status now.

## Tests

```bash
npm test          # 60 tests: the crew, and the sample app
npm run check     # only the sample app's tests, what the crew runs on every fix
```

The selftests run a whole cycle against a SonarQube stand-in and a Tirion stand-in, kill a cycle with
`SIGKILL` in the middle of a fix and check that the next process resumes without scanning again, and
check that a finished issue is not attempted twice. No key, no network, no Tirion needed.

## Honest limits

- It fixes what SonarQube reports in the paths it is given. It does not go looking for problems.
- One issue per cycle, and the change has to be small. A structural issue (a function that is too
  complex, say) is a job for a person.
- Without a model key the agents run on a deterministic offline model: the crew, its checkpoints and
  its gates are real, the thinking is a template.
- A SonarQube analysis takes a minute or two, so a cycle is not instant. The crew waits for it.

## License

MIT. See `LICENSE`.
