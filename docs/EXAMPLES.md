# Module examples

Every module (see [MODULES.md](MODULES.md)) ships **three examples** of using
it for something that isn't talos. They're how we know a module is really
general, and they'll be its demos once it's a package of its own.

## Why

Each module is headed for its own package, usable by any program, not only
talos. An example that has nothing to do with talos is the proof:

- If an example needs a talos word, a talos shape or talos's data to work,
  the module isn't general yet. Fix the module, not the example.
- Three different uses pull the module's inputs into a general shape. One use
  tends to bake that use in.
- Talos uses the module through the same calls the examples do, nothing more.

## The three

- **Varied.** Three different worlds, not three versions of one. For
  `talos-sessions`: receipts (money), recipes (cooking), explorer (a codebase).
  None is about talos, Claude sessions as such, or managing machines.
- **Each shows a different part of the module.** Name the part in the
  example's README ("It shows: ..."). Between them, the three cover what the
  module does: its main calls, its refusals and its hard cases (a reconnect,
  a backed-up queue, a question that waits).
- **Small and real.** Something a person could want: a clean expense table,
  notes kept in sync, a household's thermostats. Not a test in disguise.
- **Picked in the module's plan**, before building, with what each shows.

## What each one has

```
<module>/examples/<name>/
  README.md     what it is, "It shows:", how to run it, what's where
  data/         its own inputs (a dummy project, JSON, SQLite: whatever fits)
  run/          the last run, kept so you can open it
  main.ts       the impure edge: reads, starts, prints
  view.ts       the pure part: what's shown for what happened
  tests/        free tests, run by the module's check.sh
<module>/examples/kit/   helpers the examples share
```

- **Only the module's `index.ts` and its own kit.** An example never imports
  talos, `talos-shared` or another module, so it would work copied out on its
  own.
- **One command** runs it: `make example EXAMPLE=<name>` (add the module's
  examples to it when they arrive).
- **Free tests** run in `make test` through the module's `check.sh`, with no
  network beyond the machine and no cost.
- **When it costs something** (real Claude turns, a real service): modes to
  run live, record a run, and replay it free, plus a **live check** run by
  hand (`make live-examples`). A module that costs nothing needs none of this.

## Adding a module

1. Plan the module and its three examples together (what each shows).
2. Build the module with its own tests.
3. Build the examples, each with its tests and README.
4. Wire talos to the module through the same calls.
5. List the examples under the module in MODULES.md ("Shown by").
