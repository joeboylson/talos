# cafe-board

A café has two screens, one in the window and one by the counter, each
showing the specials file on its own loop. Through the day the owner writes
the lunch special, makes the window screen change every half hour instead of
every hour, deletes the specials file by mistake and puts it back, unplugs
the counter screen, and restarts the window's loop once it's reached its
limit. The day plays out on a pretend clock, so it takes a moment.

It shows:

- **what to run is read again each run**: the new special shows from the
  next run, and a missing file is a skipped run (`run` answers
  `"unreadable"`), not a stopped loop
- **edits from the next run**: the window's loop is saved again with a new
  schedule while it runs; its runs so far still count (`ranRunCount`)
- **gone**: an unplugged screen (`canRun` answers `"gone"`) ends its loop,
  and the loop and its history are removed
- **restarts**: a loop saved with a new start counts its limit from there
- **the store**: `openLoopStore`, one file per loop and one history each, in
  `run/loops/`

```
make example EXAMPLE=cafe-board
```

## What's where

- `data/`: the morning's and the lunch specials.
- `view.ts`: the pure part: what a screen shows, and what's said about a run
  that showed nothing. `board.ts`: the day (store, checks, clock).
  `main.ts`: runs it and keeps what was said.
- `run/`: the last run: `specials.txt`, `screens/` (what each shows last),
  `loops/` and `output.txt`.
- `tests/`: free tests, in `make test`.
