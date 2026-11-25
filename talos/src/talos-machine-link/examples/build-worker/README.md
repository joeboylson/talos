# build-worker

A build worker writes its log to a hub, line by line, as the build runs.
Partway through, the hub drops the connection. The log still arrives whole,
and no line ever reaches the hub before an older one: while the link sends
the old lines again, new ones wait their turn.

It shows:

- **a kept feed that grows**: the log so far is the feed (`keepFeed`), each
  new line goes at once (`sendLive`)
- **live sends held during a resend**: lines written while the link is
  catching the hub up wait for it, so the hub never sees a jump
- **a resend tied to its connection**: a resend cut off by a drop never
  touches the next connection's

```
make example EXAMPLE=build-worker
```

## What's where

- `data/build.log`: the build's log.
- `log.ts`: the pure part: the hub's copy, and a count of lines that came
  before an older one (it should stay 0).
- `worker.ts`: the run (hub, link, the drop). `main.ts`: reads the log, runs
  it, keeps the run.
- `run/`: the last run: `hub.log` (the hub's copy) and `output.txt`.
- `tests/`: free tests, in `make test`.
