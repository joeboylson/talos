# bakery

A small bakery's orders go through baking and tasting. The rye comes out too
sour, so the taster sends it back to baking with a note, and it passes the
second time. Every hand-off is a FHIR R5 Task.

It shows:

- **a pipeline**: steps mapped to statuses (todo, in-progress, done), with
  what each needs and its rules
- **moving with a yes**: into the oven changes the status, so it needs one;
  baking to tasting and back don't
- **assignments and reports**: who asked, who did it, their checks, and a
  taster's decision to send it back
- **notes** for whoever bakes it next

```
make example EXAMPLE=bakery
```

## What's where

- `data/`: the pipeline and today's orders.
- `bake.ts`: the day. `view.ts`: the shelf as lines. `main.ts`: reads, runs,
  keeps the run.
- `run/`: the last run: `output.txt` and the board as it ended (`board.json`).
- `tests/`: free tests, in `make test`.
