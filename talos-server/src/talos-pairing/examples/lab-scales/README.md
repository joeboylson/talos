# lab-scales

A lab links its new scales to its records system, so every weighing is
signed by the scale. Things go wrong the way they do in a busy lab: two
technicians type the same code at once, a scale asks for its key before
anyone has typed anything, a scale asks twice, and one code is typed after
it ran out.

It shows:

- **only once**: a code is approved by the first person to enter it; the
  second gets `no-such-code`
- **no key before approval**, and **one key per pairing** (`not-approved`)
- **a code's lifetime**: past it, the code is gone, entered or not

```
make example EXAMPLE=lab-scales
```

## What's where

- `data/lab.json`: the technicians and the scales.
- `lab.ts`: the morning. `view.ts`: the pure part (a record line, and who
  owns which scale). `main.ts`: reads, runs, keeps the run.
- `run/`: the last run: `output.txt` and `owners.json`.
- `tests/`: free tests, in `make test`.
