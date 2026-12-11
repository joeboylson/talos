# bakery-orders

A bakery's orders go through checking, baking, cooling and tasting. Fake workers
send back canned FHIR reports, and the script plays the world: the oven timer, the
shop owner, a customer on the phone. On the day:

- the rye's tasting finds a bad tray. The board makes a **spinoff** to re-bake just
  those loaves and keeps the rye at tasting until it's done, then tastes it again
  (the last tasting the workflow allows)
- the same tasting has a recipe idea, which becomes a **follow-up**: a job of its
  own that waits until the rye is done
- the oven breaks twice running for the cookies, so the board **holds** them until
  the shop owner releases them
- cooling is a **wait**: the oven timer rings and the program sends the signal
- the birthday cake has a requirement only the customer can tick

It shows:

- **a workflow as data** (`readWorkflow`): steps in order, who does each (a worker, a
  wait for a signal), `for` to skip a step for some kinds of task, `ticks`, and
  `spinoff_to` with `max_passes`
- **asking the board what is next** (`nextFor`) and **giving a step out**
  (`giveStep`): the claim, the assignment as a FHIR Task, and the briefing
- **taking a report** (`applyReport`): the move, the spinoff and follow-up it
  makes, the failed try counted toward a hold (`release` lets it go)
- **skipping a step** (`skipStep`) that isn't for a task, and **waiting**
  (`waitingFor` is what `nextFor` shows): sub-tasks, an earlier job, a signal, a person
- **ticks**: the worker ticks what it owns, the customer ticks the rest (`applyOutcome`)

```
make example EXAMPLE=bakery-orders
```

## What's where

- `workflow.ts`: the workflow, as plain data.
- `main.ts`: the orders, the canned reports, and the day, printing each move.
  `run` is what the test calls.
- `../kit/kit.ts`: what the three examples share: the clock, the fake worker and the
  loop that does whatever is ready.
- `tests/`: free tests, in `make test`.
