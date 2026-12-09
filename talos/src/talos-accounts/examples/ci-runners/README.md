# ci-runners

A company's CI has three runners that call Claude, on two accounts (`team`
and `org`), each with its own rules: `release` is pinned to org, `tests`
moves to org when team runs low, and `docs` only warns. Usage is checked
three times through a busy night; a runner whose account changes is started
again on it, as a real process, which says which login it got.

It shows:

- **rules per worker**: a pin, a switch that moves, and a switch that only
  notifies (`onLimit: "notify"`), side by side on the same usage
- **every account at its limit**: `tests` stays where it is (`all-at-limit`)
- **telling about a limit once**: `newHits` against the runner's last choice
- **the start settings in a real process**: `startSettings` gives the env a
  runner starts with; the runner sends back a fingerprint of its login, never
  the login, and the example checks it's the right one

```
make example EXAMPLE=ci-runners
```

## What's where

- `data/ci.json`: the accounts (dummy logins), each runner's rules, and the
  three checks' usage.
- `runners.ts`: the night (choices, alerts, starting runners). `view.ts`: the
  night as lines. `main.ts`: reads, runs, keeps the run.
- `run/`: the last run: `output.txt` and every event (`events.json`).
- `tests/`: free tests, in `make test`.
