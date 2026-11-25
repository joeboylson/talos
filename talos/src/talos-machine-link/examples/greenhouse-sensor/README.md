# greenhouse-sensor

A greenhouse sensor reports temperature and humidity every half hour (once a
second here). Partway through the morning the hub freezes: it takes the
connection but says nothing. The sensor's link notices the silence, gives up
on the connection, dials again, and the hub has the newest reading once more.

It shows:

- **a kept latest message**: only the newest reading matters (`keepLatest`),
  so nothing piles up while the hub is away
- **giving up on a silent hub**: no message for `silentAfterMs`, so the link
  closes the connection and reports it as silence (`closeCode: null`)
- **reconnecting** with growing waits

```
make example EXAMPLE=greenhouse-sensor
```

## What's where

- `data/readings.json`: a morning of readings.
- `reading.ts`: the pure part: the hub's newest reading, and how a line reads.
- `sensor.ts`: the run (hub, link, the freeze). `main.ts`: reads the
  readings, runs it, keeps the run.
- `run/`: the last run: `output.txt`, and `hub.json` (what the hub ended with).
- `tests/`: free tests, in `make test`.
