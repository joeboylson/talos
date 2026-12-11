# proofreader

A short manuscript in, a list of its spelling mistakes out. The worker may only
read, so the manuscript stays exactly as it was.

It shows: the read set (`READ_TOOLS`), a run that finishes, its final reply
(read into a list of fixes), and the usage Claude Code reported.

```
make example EXAMPLE=proofreader              # live: real Claude Code (haiku)
make example EXAMPLE=proofreader MODE=record  # live, and save its output
make example EXAMPLE=proofreader MODE=replay  # play the saved output, no Claude
```

`CLAUDE_CODE=<path>` picks which Claude Code runs (default: `claude` on the path).

## What's where

- `data/manuscript/`: two chapters with five planted mistakes. Copied fresh
  into `run/work/` each run.
- `expected.json`: the planted mistakes, for the tests. It sits outside
  `data/`, so the worker never sees it.
- `view.ts` (pure: the job and what's shown), `main.ts` (runs it).
- `recordings/run.jsonl`: a real run's output, which `MODE=replay` and the
  tests play back through `runWorker` with a stand-in for Claude Code.
- `tests/`: free tests, in `make test`.
