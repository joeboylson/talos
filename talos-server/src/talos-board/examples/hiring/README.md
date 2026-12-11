# hiring

A small team hires a pastry chef. Two candidates go through screening, reference
checks, interviews, an offer, and a wait for the answer. Fake workers send back
canned FHIR reports, and the script plays the people. On the day:

- Alex's first reference check can't say why Alex left, so it makes a **spinoff**
  (reach the second referee). The spinoff runs the same step again for just that
  question, and Alex's check waits for it, then goes through once more as its
  last pass
- Bo's application file won't open, twice running, so the board **holds** Bo until
  the recruiter releases it
- the interviews' requirements are ticked by **the people who own them**: the
  worker marks the exercise, the hiring manager and the recruiter tick their own
- each offer **waits for the candidate's answer**, a signal

It shows:

- **a spinoff of the same step** (`spinoff_to` and `max_passes`), and how the board
  skips the steps that aren't for a spinoff (`for`, and a ticking step with nothing
  to tick)
- **the briefing** (`briefingFor`, handed out by `giveStep`): the script prints the
  part about the task, with the spinoff and how it ended
- **who may tick what**: requirements with different owners, and a task that waits
  for a person (`waitingFor`) until they tick
- **holding and releasing**: a failed report counted as a failed try

```
make example EXAMPLE=hiring
```

## What's where

- `workflow.ts`: the workflow, as plain data.
- `main.ts`: the candidates, the canned reports, and the days, printing each move.
  `run` is what the test calls.
- `../kit/kit.ts`: what the three examples share: the clock, the fake worker and the
  loop that does whatever is ready.
- `tests/`: free tests, in `make test`.
