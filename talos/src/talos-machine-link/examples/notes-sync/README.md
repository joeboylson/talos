# notes-sync

A laptop keeps a folder of notes on a small hub. It edits one, then the hub
restarts and forgets everything. A few seconds later every note is back on
the hub, edit included, and the laptop did nothing but keep its notes.

It shows:

- **kept feeds**: the notes are one feed (`keepFeed`), sent again in paced
  batches after every reconnect; an edit goes at once (`sendLive`)
- **a kept latest message**: the list of note names (`keepLatest`), sent
  before the notes so the hub knows which to drop
- **reconnecting** to a hub that went away, with nothing for the program to do

```
make example EXAMPLE=notes-sync
```

## What's where

- `data/notes/`: the laptop's notes.
- `copy.ts`: the pure part: the hub's copy, built from what arrives, and how
  it compares with the laptop's.
- `sync.ts`: the run (hub, link, edit, restart). `main.ts`: reads the notes,
  runs it, keeps the run.
- `run/`: the last run: `hub/` (the hub's copy, note by note) and
  `output.txt`.
- `tests/`: free tests, in `make test`.
