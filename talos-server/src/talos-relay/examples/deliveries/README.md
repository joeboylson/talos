# deliveries

Two courier companies share one small hub. Swift's couriers, Ana and Ben,
report each stop as they go; Pedal's courier Cy does too. Swift's dispatch
desk opens late, mid-morning, and still sees every route so far. Ana finishes
her route and it leaves the board; a night desk that opens later sees only
Ben's. Pedal's desk never sees a Swift stop.

It shows:

- **feeds with the program's merge**: each route is a feed on its courier
  (`keepFeed`), and a stop's newest status replaces its older one
  (`mergeFeed`)
- **a late viewer catching up**: when a desk opens (`onViewerOpened`), it's
  sent every kept route of its company's couriers (`deviceList`,
  `feedNames`, `feed`)
- **ending a feed**: a finished route is dropped (`endFeed`), so no later
  desk sees it
- **owners kept apart**: a stop goes only to its own company's desks
  (`sendToViewers`)

```
make example EXAMPLE=deliveries
```

## What's where

- `data/day.json`: the companies, their couriers, and the day's stops.
- `view.ts`: the pure part: merging a route's stops, and a desk's board.
- `dispatch.ts`: the run (hub, couriers, desks). `main.ts`: reads the day,
  runs it, keeps the run.
- `run/`: the last run: `output.txt`, and `boards.json` (each desk's board).
- `tests/`: free tests, in `make test`.
