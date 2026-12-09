# study-plan

A student plans the week before an exam as reminders: flashcards every
weeknight until Friday, two mock papers at the weekend, a quiz every 45
minutes on Monday morning, a podcast on Wednesdays or the 1st and 15th. The
week is worked out in a moment and printed as a calendar, with the plans
that aren't allowed turned down first.

It shows:

- **cron schedules**: ranges, lists, steps, and cron's rule that a day and a
  weekday both set means either one (`listening`)
- **limits**: a number of runs or an end time, and a loop ending when it's
  reached (`checkLoop`, ended)
- **the rules on what's allowed**: at most 7 days, a real schedule
  (`loopProblem`), and **the next run** (`nextRunMs`)
- all of it pure: no files, no timers

```
make example EXAMPLE=study-plan
```

## What's where

- `data/plan.json`: the week's reminders.
- `plan.ts`: the pure part: the plan read and checked, and the week, a check
  a minute. `view.ts`: the calendar's lines. `main.ts`: reads the plan,
  prints and keeps the calendar.
- `run/calendar.txt`: the last run.
- `tests/`: free tests, in `make test`.
