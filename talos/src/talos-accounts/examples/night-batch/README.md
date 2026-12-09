# night-batch

A writer has a novel's chapters summarised overnight, one every 20 minutes,
on two Claude accounts: `home` first, `studio` when home runs low. Home
reaches 90% of its 5-hour limit partway through, so the batch moves to
studio; when home's limit resets, the batch moves back.

It shows:

- **moving at a percent**: the switch rules (`readRules`) and
  `chooseAccount` with the worker's current account
- **moving back on reset**: a limit past its reset time counts as empty
  (`windowAt`), so home has room again
- **the start settings**: each job would start with `startSettings`; only the
  variable's name is shown, never the login
- **usage through a passed-in reader**: `checkUsage` reads a meter the
  example keeps, standing in for the service

```
make example EXAMPLE=night-batch
```

## What's where

- `data/batch.json`: the accounts (dummy logins), the rules, the starting
  usage, what each summary costs, and the chapters.
- `batch.ts`: the night (the meter and the choices). `view.ts`: the night as
  lines. `main.ts`: reads, runs, keeps the run.
- `run/`: the last run: `output.txt` and each job's choice (`runs.json`).
- `tests/`: free tests, in `make test`.
