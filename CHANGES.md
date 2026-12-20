# Night Shift v4: two changes

Base: `main` at `b575665`. Nothing else in the project was touched: `sample-app/` is byte for byte
what it was, the SonarQube setup is unchanged, and the quality gate is not configured here.

- `night-shift-v4.zip` is the whole project on that base.
- `night-shift-v4-patch.zip` is only the changed and added files. It applies to `b575665` and to any
  newer `main`, because it touches no file the crew writes.

---

## 1. An attempt that never reached a result is tried again

**What was wrong.** `state.recordAttempt` retired an issue on any outcome it had a name for, and
`scan` skipped every issue with a record. So an attempt that ended `unconfirmed` (SonarQube never
confirmed in time), `committed` (push off), `no-change`, or `failed` (the commit failed) was treated
as done. The issue was still open, still fixable, and the crew skipped it for the rest of the night
and sat idle.

**What changed.**

- `crew/state.mjs`: an issue is retired only by a definite outcome, `fixed`, `discarded` (the checks
  rejected the change) or `reverted` (SonarQube still reported it). `cancelled`, `unconfirmed`,
  `committed`, `no-change` and `failed` leave the issue in the queue. `wasAttempted` now means
  "retired", so `scan` offers the issue again.
- An unfinished attempt is no longer overwritten by nothing: the record keeps `tries` and `firstAt`,
  and a retry replaces it, so the state and the morning report show what happened last. The totals
  follow the same rule, so a retry that ends `fixed` does not leave a `cancelled` behind.
- `crew/tools.mjs`: a Tirion run that is killed, cancelled, timed out or stops before it answers
  (`exit 130/137/143`, status `cancelled`/`incomplete`) is recorded as `cancelled`, and the
  half-finished edit is thrown away with `git reset --hard`, so the retry starts from clean code.
  `scan` also writes a `retrying` list and one log line saying those issues are being tried again.
- `crew/report.mjs`: a cancelled attempt is listed under "Did not land" and counted.
- A state file from an older night, with no `retired` field, is still read by its outcome.

**What stays exactly as it was.** Omega still checkpoints after every superstep, and a killed
process still resumes the cycle it was in without scanning again. A finished cycle is still not
repeated by the next process. Both tests are still there; the second one now runs with push on, so
the issue it fixes is retired by a definite outcome.

**Tests.** `selftest/state.test.mjs` now covers the retirement table, the retry of a cancelled
attempt, and the older state file. `selftest/cycle.test.mjs` adds two cycles end to end: an
unconfirmed attempt is taken again on the next cycle, and a cancelled run leaves the issue in the
queue with a clean tree.

---

## 2. `sample-app-2`: a real queue of ten defects

Ten defects, one per rule the crew already fixes, over three small dependency-free files, plus a
test file that pins the behaviour each fix has to keep. Every defect is a bug a person would fix,
not a marker: a guard that can never fire, a lookup that only ever sees the first row, an average
that is always zero, a dead fallback, a price printed with an argument the function never had.

| # | Where | Rule | What is wrong | The correct fix |
| --- | --- | --- | --- | --- |
| 1 | `sample-app-2/orders.js:28` | `javascript:S7773` | `if (isNaN(number))` where `number` is already a `Number` | `if (Number.isNaN(number))` |
| 2 | `sample-app-2/orders.js:36` | `javascript:S1751` | the `for` loop returns on its first pass, so only the first line is ever looked at | `return lines.find((line) => line.reference === reference);` and drop the `return undefined` under it |
| 3 | `sample-app-2/orders.js:46` | `javascript:S2123` | `total = total++;` throws the increment away, so the average is always 0 | `total += line.quantity;` |
| 4 | `sample-app-2/stock.js:7` | `javascript:S4125` | `typeof entry.units === "String"` can never be true, so a count that is not a number is passed straight through | `if (typeof entry.units !== "number")` |
| 5 | `sample-app-2/stock.js:17` | `javascript:S1862` | `else if (entry.units <= 1)` repeats the condition above it, so the "soon" shelf is unreachable | `} else if (entry.units <= 2) {` |
| 6 | `sample-app-2/stock.js:25` | `javascript:S905` | `entry.units;` is a statement with no effect | delete the line |
| 7 | `sample-app-2/format.js:12` | `javascript:S930` | `formatMoney(line.price, "INR", 2)` passes three arguments to a two-argument function | `formatMoney(line.price, "INR")` |
| 8 | `sample-app-2/format.js:21` | `javascript:S1763` | `return 5;` sits under `return 0;` and can never run | delete the line |
| 9 | `sample-app-2/format.js:27` | `javascript:S2688` | `rate === Number.NaN` is always false, so the guard never fires | `if (Number.isNaN(rate))` |
| 10 | `sample-app-2/format.js:36` | `javascript:S1244` | `ratio === 0.1` compares floats with `===` | `return Math.abs(ratio - 0.1) < 0.0001;` |

`Number.NaN` rather than `NaN` on line 27 is deliberate: a bare `NaN` comparison is reported twice,
as `S2688` and again as `S7773`, and the queue is meant to be exactly ten issues.

**Registration.** `night-shift.config.json` lists `sample-app-2` with `includePaths: ["sample-app-2/"]`
and the same SonarQube project, so a plain `npm run crew` works both queues, one cycle each. A test
run in a scratch repository, against a SonarQube stand-in that returns the ten issues, logs:

```
scan sample-app-2: 10 open, 10 in scope, 10 to try, gate ERROR
```

**Checks.** `npm run check` and `npm test` now run both apps' tests. They pass with the ten defects
in place (40 checks) and pass again after the ten fixes above, which is what lets the crew's own
"checks passed" gate work in both directions. A fix that changes behaviour fails them: the tests pin
the reference found by the lookup, the exact price string, the shelf that waits for the normal run,
the zero average, and the boundary step.

**The guard test** (`selftest/sample-app.test.mjs`) now asserts the ten defects by file, rule, line
and pattern, and each rule once. Its old `javascript:S6679` entry for `sample-app/tickets.js` is
gone: the crew fixed that `isNaN` itself (commit `fefa401`), so the entry no longer matched the tree.

---

## Will the quality gate go red when this lands?

**Yes.** Nine of the ten are bugs (reliability), so `new_reliability_rating` drops well below A on
the new code, and the gate is red until the crew fixes them. That is the point of the queue: a red
gate with ten real issues is the night's work, and the crew turns it green one confirmed fix at a
time. If you need a green gate at the same moment, land change 1 on its own first, or land this
after the six-hour run.

## Will the crew's scanner see all ten?

**Yes.** SonarQube Cloud's automatic analysis reads none of `sonar-project.properties` and analyses
the whole repository on every push, so `sample-app-2/` is analysed like any other folder. The crew
then asks the same SonarQube project for its open bugs and code smells and keeps the paths that
start with `sample-app-2/`. Ten issues, ten paths, all in scope, as the scan line above shows.

Two caveats worth knowing:

- `sonar-project.properties` still names only `crew` and `sample-app` as sources. That file is only
  read by a local or CI scanner, not by automatic analysis, and it was left alone as instructed. If
  you ever switch to a CI scan, add `sample-app-2` to `sonar.sources` and `sample-app-2/test` to
  `sonar.tests`.
- `README.md` was not touched, so it still describes `sample-app/` only.

## One thing I found and did not change

When SonarQube still reports an issue after a pushed fix, the crew reverts the commit
(`crew/tools.mjs`, `revertHead`). That commit also carries the cycle's own evidence in `runs/`, so
the revert deletes `scan.json`, `apply_fix.json` and `verify.json` for that cycle, and `record` then
finds no `apply_fix.json`, counts an idle cycle and does not record the rejection. The issue is
still retried (so nothing sits idle), but the morning report says "idle" where it should say
"reverted", and that cycle is missing from the run log. It is not part of either change, so I left
it alone. The smallest fix is to restore `runs/<night>` from the reverted commit right after the
revert, or to stop committing `runs/` inside the fix commit.
