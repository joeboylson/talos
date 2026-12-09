# kiosk-restart

An audio-guide kiosk in a museum gallery links itself to the collections
system. It shows a code for the front desk to enter, then the power goes out.
When it boots again it shows the same code, since it kept it in a file,
instead of asking for another. Nobody gets to it in time, so that code runs
out and the kiosk asks for a new one, which the front desk enters.

It shows:

- **keeping the code being waited on** (`store`): `read`, `save` and
  `forget`, here a JSON file
- **a code running out**: the hub says `expired`, the kept code is
  forgotten, and a new one is shown (`onExpired`)
- **the file gone once linked**: an entered code is spent

```
make example EXAMPLE=kiosk-restart
```

## What's where

- `data/kiosk.json`: the kiosk's name, the museum's service, the staff member.
- `kiosk.ts`: the run, against the kit's hub. `view.ts`: the pure part (the
  kiosk's screen). `main.ts`: reads, runs, keeps the run.
- `run/`: the last run: `output.txt` (the waiting code's file is gone by the
  end).
- `tests/`: free tests, in `make test`.
