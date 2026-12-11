# recipe-box

A box of ten recipes, and a worker asked to check each one for ingredients
the method uses but the list forgets. It gets five seconds, which isn't
enough, so it is stopped part way.

It shows: a time limit running out, the worker and everything it started being
ended (its whole process group), and a stopped run's outcome and cause
(`stopped`, `timeout`), with no reply.

```
make example EXAMPLE=recipe-box              # live: real Claude Code (haiku)
make example EXAMPLE=recipe-box MODE=record  # live, and save its output
make example EXAMPLE=recipe-box MODE=replay  # play the saved output, no Claude
```

`CLAUDE_CODE=<path>` picks which Claude Code runs (default: `claude` on the path).

## What's where

- `data/recipes/`: ten recipes, six with a missing ingredient. Copied fresh
  into `run/work/` each run.
- `expected.json`: the missing ingredients, for a run given more time.
- `view.ts` (pure: the job and what's shown), `main.ts` (runs it).
- `recordings/run.jsonl`: a real run's output up to where it was cut off. The
  stand-in that replays it then waits, so the replay is cut off too.
- `tests/`: free tests, in `make test`.
