# sample-app-2: the crew's second queue

Ten real defects in three small files, one per rule the crew already fixes, so a night has a queue
instead of a single issue. Every one is a bug a person would fix: a guard that can never fire, a
loop that only ever looks at the first row, an average that is always zero, a `typeof` compared to
a value that does not exist, a price printed with an argument the function never had.

| File | Rules |
| --- | --- |
| `orders.js` | `S7773` `isNaN` instead of `Number.isNaN`, `S1751` a loop with one iteration, `S2123` a useless `total = total++` |
| `stock.js` | `S4125` `typeof` compared to `"String"`, `S1862` the same condition twice, `S905` a statement with no effect |
| `format.js` | `S930` an extra argument in a call, `S1763` unreachable code, `S2688` `Number.NaN` compared with `===`, `S1244` a float compared with `===` |

The tests in `test/` cover the behaviour every fix has to keep, so a fix that changes what the code
does is caught before it is committed. They pass with the defects in place and after the fixes.

```bash
npm run check        # both sample apps, the checks the crew runs on every fix
```
