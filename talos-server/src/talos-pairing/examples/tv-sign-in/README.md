# tv-sign-in

A TV in the living room signs in to a streaming service. It shows a code;
Rosa, signed in on her phone, types it in lowercase with a space; the TV sees
it was Rosa, collects its key, and loads her "continue watching" row. The
service, a small server on localhost, keeps only a hash of each TV's key.

It shows:

- **the main calls behind real routes**: `start`, `check`, `approve` and
  `collect`, over HTTP on localhost
- **forgiving typing**: any case, spaces, no dash
- **a key handed out once**: collecting again is refused (`not-approved`)
- **checking a key later**: `parseDeviceKey` and a stored hash; a guessed
  secret gets nothing

```
make example EXAMPLE=tv-sign-in
```

## What's where

- `data/viewers.json`: the service's viewers and their shows.
- `hub.ts`: the streaming service. `tv.ts`: the run. `view.ts`: the pure part
  (how a phone types a code, what the TV says). `main.ts`: reads, runs, keeps
  the run.
- `run/`: the last run: `output.txt` and `paired-tvs.json` (what the service
  stored).
- `tests/`: free tests, in `make test`.
