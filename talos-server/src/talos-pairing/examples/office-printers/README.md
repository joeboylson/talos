# office-printers

An office plugs in a morning's worth of new printers, and they all ask the
print server for a code at once. Each network (a floor) may have two waiting,
and the whole office four. Nobody enters the codes in time, so they run out;
the printers that were turned away try again, get codes, and the admin lets
them in.

It shows:

- **the limits on waiting pairings**: per source (`too-many-from-source`) and
  in all (`too-many-waiting`)
- **codes running out**: a hand-moved clock passes the lifetime, and the
  room frees up
- **approving and collecting** for a run of devices

```
make example EXAMPLE=office-printers
```

## What's where

- `data/printers.json`: the printers and the network each is on.
- `office.ts`: the morning. `view.ts`: the pure part (a line of the admin's
  log). `main.ts`: reads, runs, keeps the run.
- `run/`: the last run: `output.txt` and `rounds.json`.
- `tests/`: free tests, in `make test`.
