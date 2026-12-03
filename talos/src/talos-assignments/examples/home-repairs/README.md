# home-repairs

A household keeps its repair list in a file. On day one, jobs are handed out:
the tap gets fixed, and the hall light is half done when the day ends. On day
two, a fresh start reads only the file, sees exactly what's waiting, and
finishes it.

It shows:

- **a board kept by the program**: the module holds nothing; the board is
  saved as JSON and read back (`readBoard`)
- **what's next** (`whatsNext`): reports to read, jobs to hand out, jobs held
- **a briefing** (`briefingFor`): what someone picking up a job needs

```
make example EXAMPLE=home-repairs
```

## What's where

- `data/`: the pipeline and the jobs.
- `repairs.ts`: the two days. `view.ts`: what's next, as lines. `main.ts`:
  reads, runs, keeps the run.
- `run/`: the last run: `output.txt` and `board.json`.
- `tests/`: free tests, in `make test`.
