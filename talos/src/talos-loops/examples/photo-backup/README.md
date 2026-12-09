# photo-backup

A laptop backs up its photos every 15 minutes until lunchtime. The first
backup is slow, so the next one due finds it still copying and is skipped. A
new photo comes off the camera and goes in the next backup. Then the lid is
shut for two hours: on waking, the backups due meanwhile are counted once,
not all run at once. The morning plays out on a pretend clock, so it takes a
moment.

It shows:

- **checking**: `checkLoops` asks whether the loop can run now (`canRun`:
  busy while a backup copies) and runs what's due (`run`)
- **the checks over time**: `repeatChecks`, each from the last one's time,
  on the kit's pretend clock
- **late runs**: runs due while nothing was checking, skipped as missed
- **the history**: kept by `openLoopStore` in `run/loops/`, one line a run

```
make example EXAMPLE=photo-backup
```

## What's where

- `data/camera/`: the photos to start with. `data/later/`: one that comes
  off the camera later.
- `view.ts`: the pure part: which photos to copy, and what's said about a
  skipped run. `backup.ts`: the run (store, checks, clock). `main.ts`: runs it
  and keeps what was said.
- `run/`: the last run: `photos/`, `backup/`, `loops/` (the loop and its
  history) and `output.txt`.
- `tests/`: free tests, in `make test`.
