# sample-app: the crew's queue

A small support-desk library, written the way this service was written in 2021 and kept that way.

It is here on purpose. SonarQube reports 18 real issues in these three files:

| File | What SonarQube finds |
| --- | --- |
| `tickets.js` | a sort with no compare function, `NaN` compared with `===`, `isNaN` instead of `Number.isNaN`, a loop that can only run once, a useless `x = x++`, `length >= 0`, an extra argument in a call, a `map` whose result is dropped |
| `dates.js` | a second sort with no compare function, a `for` loop whose counter moves the wrong way, `typeof` compared to `"strng"` |
| `report.js` | an extra argument in a call, `reduce` with no initial value, a statement with no effect, unreachable code, a duplicated `if` condition, a float compared with `===` |

Every fix is a small, local edit, and the tests in `test/` pass before and after: they cover the
happy path, the way the tests of a service like this usually do.

Run it:

```bash
node sample-app/cli.js sample-app/tickets.txt
npm run check        # the tests the crew runs on every fix
```

Delete this folder and the project has no work for the crew: `npm run reset -- --drop --yes` does
that in one command if you ever need the quality gate green in a hurry.
