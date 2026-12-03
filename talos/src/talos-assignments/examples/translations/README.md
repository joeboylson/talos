# translations

A translation desk gets two documents. The German safety sheet's first report
is rushed, so the desk turns it back until it has real checks. The Japanese
café menu can't be done without a glossary: it fails twice, a third try isn't
allowed, and it waits until a person finds the glossary and releases it.

It shows:

- **reports held to a shape**: a vague check is turned back with what to fix,
  and nothing is saved until it's right
- **two tries a step**: a second failure in a row holds the task, and no
  third assignment can be made
- **a person's release**, with why, saved as a note

```
make example EXAMPLE=translations
```

## What's where

- `data/`: the pipeline and the documents.
- `desk.ts`: the day. `view.ts`: the desk as lines. `main.ts`: reads, runs,
  keeps the run.
- `run/`: the last run: `output.txt` and `board.json`.
- `tests/`: free tests, in `make test`.
