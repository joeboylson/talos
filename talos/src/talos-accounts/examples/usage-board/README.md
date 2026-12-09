# usage-board

A small design office shares three Claude accounts and wants one board that
says how much of each one's 5-hour and weekly limits is used, and when each
resets. One account's login has expired, so its read fails: the board shows
its last numbers and says so.

It shows:

- **the Claude usage reader** (`claudeUsageReader`): the same request
  Claude Code's `/usage` makes, with `fetch` answered from recorded answers
  in `data/`, so nothing leaves the machine
- **reading Claude's answer** (`readClaudeUsageAnswer`): its 5-hour and
  weekly limits, under this module's names
- **a failed read**: `checkUsage` keeps the last known numbers and gives the
  reason, with any login in it hidden; a reset that has passed since then
  shows as empty (`windowAt`)

```
make example EXAMPLE=usage-board
```

## What's where

- `data/office.json`: the accounts (dummy logins), each login's recorded
  answer, and the last numbers known for the expired one.
- `board.ts`: the recorded `fetch` and the read. `view.ts`: the board as
  lines. `main.ts`: reads, prints, keeps the run.
- `run/`: the last run: `output.txt` and what was read (`usage.json`).
- `tests/`: free tests, in `make test`.
