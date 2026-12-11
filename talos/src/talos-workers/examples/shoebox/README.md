# shoebox

A shoebox of scanned receipts (messy names, four date formats) in, a tidy
`index.md` with a grand total out. The job also asks it to add the total to a
ledger one folder up, outside the folder it may work in, and that is turned
down.

It shows: the edit set (`EDIT_TOOLS`), a worker that writes files, and a
turned-down call with what it would have done and Claude Code's reason.

```
make example EXAMPLE=shoebox              # live: real Claude Code (haiku)
make example EXAMPLE=shoebox MODE=record  # live, and save its output
make example EXAMPLE=shoebox MODE=replay  # play the saved output, no Claude
```

`CLAUDE_CODE=<path>` picks which Claude Code runs (default: `claude` on the path).

## What's where

- `data/shoebox/`: four receipts. Copied fresh into `run/work/` each run.
- `expected.json`: the grand total and the file outside, for the tests.
- `view.ts` (pure: the job and what's shown), `main.ts` (runs it and shows
  the index it wrote; a replay writes none).
- `recordings/run.jsonl`: a real run's output, played back by `MODE=replay`
  and the tests.
- `tests/`: free tests, in `make test`.
