# baby-monitor

A baby monitor shows its pairing code on a little screen, and the upstairs
neighbour, visiting, sees it and types it into their own app first. Before
anything is linked, the monitor asks Jun whether that was her. She says no,
so no key is made for the neighbour. She presses pair again, types the new
code herself, says yes, and the monitor streams to her phone.

It shows:

- **asking the owner at the device** (`confirmApprover`) before any key is
  collected
- **a refusal**: `{ ok: false, reason: "not-confirmed", approver }`, and the
  code spent
- **pairing again** with a fresh code

```
make example EXAMPLE=baby-monitor
```

## What's where

- `data/household.json`: the monitor, the app, the parent and the neighbour.
- `monitor.ts`: the run, against the kit's hub. `view.ts`: the pure part (what
  the monitor asks and says). `main.ts`: reads, runs, keeps the run.
- `run/`: the last run: `output.txt`.
- `tests/`: free tests, in `make test`.
