# support-queue

A support desk's tickets go through triage, a reply, a review, a sign-off,
sending, and a wait for the customer to answer. Fake workers send back canned FHIR
reports, and the script plays the people around them. On the day:

- the reviewer **sends T2's reply back** to be rewritten, with a note for whoever
  rewrites it
- T3's report has no summary, so the board **refuses it**: twice running holds the
  ticket until the support lead releases it
- T1's reply turns up a second problem, which becomes a **follow-up** ticket that
  waits for T1; the same report carries a **question** for a person
- T1's refund needs finance to tick it, so T1 **waits for a person**
- every ticket ends by **waiting for the customer's answer**, a signal

It shows:

- **a decision that sends a task back** (`next:<step>` in a report): the move, the
  `sentBack` mark in the history, and the note the next worker is shown
- **a report the board refuses** (`applyReport`): checked against the FHIR Task it
  was given out as, counted as a failed try, its assignment cancelled with the reason;
  two in a row hold the task (`release` lets it go)
- **questions** are returned for a person and never stored on the board
- **requirements owned by a person** (finance) that the board waits for, and that
  only that owner can tick (`applyOutcome` by their role)
- **follow-ups** (they start at the first step and wait for the top task) and
  **signals** (waits for the outside world)

```
make example EXAMPLE=support-queue
```

## What's where

- `workflow.ts`: the workflow, as plain data.
- `main.ts`: the tickets, the canned reports, and the day, printing each move.
  `run` is what the test calls.
- `../kit/kit.ts`: what the three examples share: the clock, the fake worker and the
  loop that does whatever is ready.
- `tests/`: free tests, in `make test`.
