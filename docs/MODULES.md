# Modules

Talos is being split into blocks, each with one job. A block takes a fixed set
of inputs, gives a fixed set of outputs, and knows nothing about talos. It's
tested on its own. Talos itself is then the layer that wires the blocks together
and adds what only talos needs: machines, owners, folders, settings and the page.

This is the dev rules' functional style (small pure parts, side effects at the
edges, see [DEV_RULES.md](DEV_RULES.md)) applied to whole blocks instead of
single functions.

**Where this is going:** each module becomes its own package that any program
can use, not only talos. So every module is written to be as general and
composable as it can be: everything specific is passed in, its words are its
own (not talos's), and three examples outside talos prove it.

## Rules

- **Modules first, packages later.** Each block is a folder inside the app,
  not its own package. It's written so it could become a package later without
  changes: it's used only through its `index.ts`, and it never reaches into
  talos or another block's insides.
- **Inputs and outputs, nothing else.** A block's `index.ts` lists everything
  it takes in and gives out. Anything talos-specific is passed in, never
  imported.
- **Each module stands on its own.** It depends on nothing else in talos: not
  another module, not talos's own code. The one exception is `talos-utils`
  (below), if it needs one of its helpers.
- **No `talos-shared`.** No module imports `talos-shared`. That package is part
  of talos's specific layer: what talos's own programs (talos, the server, the
  page) share. A module owns its own shapes, limits and helpers, and talos
  converts them into `talos-shared`'s messages.
- **No database.** No module reads or writes the database. Talos's own layer
  does that: it gives a module the data it needs (like the machine list, or the
  pairings waiting) and stores what the module hands back.
- **Tested alone.** Each block has its own tests that run without the rest of
  the app, and one check script inside it that typechecks it and runs its tests
  and its examples' free tests. Everywhere talos is tested calls that script, so
  the module's own repo could run the same one.
- **Shown by three examples.** Each module has three examples, inside it, of
  using it for something that isn't talos: three different worlds, each
  showing a different part of the module. An example uses the module's
  `index.ts` plus its own helpers (in `examples/kit/`), brings its own data (a
  dummy project, a JSON file, a SQLite database, whatever fits), runs with one
  command, keeps its run in a folder you can open, and has its own tests. Talos
  uses the module through the same calls the examples do. How to pick and
  build them: [EXAMPLES.md](EXAMPLES.md).
- **Split only along a real edge.** A block exists because what goes in and out
  of it can be described on its own. A block that only passes calls through
  to another isn't worth having.
- **Named `talos-<job>`.**

## The blocks

Each block below is listed as what goes in → what comes out.

- **`talos-sessions`** (created). Runs Claude Code and gets output back from it.
  - In, when the session runner starts: its home (the folder it keeps its own
    files in), a folder check (it must make sure the folder is there, since
    the runner never looks, and answer within a time limit of its own), a logger, the kinds of output the program
    defines, what a prose turn may send, and (if sessions hand off) which
    kind is the handoff note, the note to save from it, and the message that
    has a cleared session pick up, which mustn't hold any of the note. A kind
    can save what its call points to before its output is taken, or say why
    it can't, and the program can be told when a session ends, so what was
    saved can go. It can also limit replies: each level's most words and
    what the session is told, and the level a new session starts at. Tests can also set the command it
    runs as Claude; otherwise it runs the pinned Claude Code, headless (no
    terminal: JSON lines on its input and output).
  - In, through its plain calls (`connectToSessions({ home, runnerScript })`):
    start a session in a folder, send it a message with any images (one per
    turn, waiting while a turn runs), send a waiting one now by its id (it
    stops the turn and goes in next), hand it off, read and set when
    sessions hand off, interrupt its turn, answer a
    permission question it waits on (allow or deny), answer Claude's own
    questions (one answer for each), set how long its replies may be, stop it, ask it for a kind of output, answer an open output by its id, list the sessions,
    follow events, and start, check or stop the session runner itself.
  - Out: results and refusals for each call; each session's state (from its
    stream), the path of the folder it started in, whether its mod's link is up or lost, whether its running
    turn was started by Claude Code on its own, its asks
    (state and latest answer per kind), its open outputs, the newest output
    of each kind that keeps it, its conversation as
    entries in conversation order (outputs and dropped markers included),
    how full its conversation is and how far a handoff has got, the handoff
    settings, its waiting messages (each with its id), the permission questions it waits on (each with
    its tool and all it would do, unless that's too big to show, or Claude's own questions and their
    options), notices like a dropped answer, and each
    waiting message given back (with the request id it was sent with) when
    an interrupt means it won't go in.
  - Refusal codes: `no-such-session`, `already-running`, `too-many-sessions`,
    `folder-not-allowed`, `folder-missing`, `folder-unreadable`,
    `folder-slow`, `folder-busy` and `folder-failed` (the folder check's own
    reasons), `already-asking`,
    `closed` (that question has closed, or that message isn't waiting any more), `not-a-choice`, `not-shown` (a
    call that can't all be shown can't be allowed), `not-sendable` (a
    choice that would act as a command), `too-many-waiting` (it already has
    as many messages waiting for their turn as it takes), `link-lost` (its
    mod is gone, so asks can't work) and `no-claude-code` (the machine hasn't the
    one Claude Code version talos runs) and `not-running` (an interrupt with
    no turn running) and `not-now` (it can't hand off yet). A malformed
    request, or a session runner that can't be reached, throws instead.
  - Its home holds: `runner.sock` (the plain calls) and `runner-link.sock`
    (the sessions' mods),
    `mod/<hash>/` (the mod's snapshot), `claude-code/<version>/claude` (the
    pinned Claude Code, a hard link to the installer's copy), `runner.lock` (the one runner holding the home),
    `runner.lock.turn` (held while a starting runner looks at that lock and takes it),
    `runner.log` (moved to `runner.log.1` past 10 MB when a runner starts),
    `quarantine.log` (dropped items' data), `handoff.json` (the handoff
    settings), `handoffs/<session>/` (each session's newest 50 notes) and `session-groups.json` (what a runner that dies outright leaves to end).
  - Holds: the session runner, the mod (`mod/`, run inside every session's
    Claude Code, with its own tests under Claude Code's kit; it gives the
    session talos's tools, asks the runner about each tool call and Stop,
    and refuses every other mod's hooks), the link server, the stream
    reader, the lane and output rules, held answers, and its own copies of
    the shapes and limits it shares with `talos-shared`.
  - Known limit: if a disk goes bad between the folder check and the spawn,
    the spawn can hang, and every session with it.
  - Known limit: it trusts everything that runs as the same user. A session's
    link secret is in its Claude Code's memory, which anything running as
    that user could read, and then post to the link as the mod: put up
    questions with buttons, or answer an asked-for turn. It can also open
    the control socket, which is this user's like the rest, and drive every
    session through it. The fix is running sessions as a separate OS user,
    left until talos runs for more than its one owner.
  - Shown by: `examples/receipts`, `examples/recipes`, `examples/explorer`.
  - Lives in: `talos/src/talos-sessions/`, tests in its own `tests/` and each
    example's `tests/`, all run by its `check.sh`.
- **`talos-machine-link`** (created). Keeps a device connected to a hub
  (talos: a machine to the server). It carries messages without reading them.
  - In: the hub's address; a way to get the key before each connect (pairing
    stays outside); messages to send now; kept feeds, in order, each the
    latest as the program hands it over (the link never merges); a logger
    and limits.
  - Out: messages from the hub (its keep-alive answered inside); connected
    or disconnected, once per connection, with why (replaced, removed,
    silent, unreachable); each retry's wait.
  - Holds: the socket and its 75 s silence close; reconnecting (2 s,
    doubling to 30 s, reset once a connection has stayed up); the keep-alive;
    the resend after a reconnect, paced, a feed's live sends held until its
    resend is done, and tied to the connection it started on.
  - Calls: `connectToHub(options)` gives `send`, `keepLatest` (one message
    the hub must always have the newest of), `keepFeed` /
    `sendLive` / `dropFeed` (an ordered list of items, resent in batches),
    `isConnected` and `stop`. Its keep-alive is its own: the hub sends
    `{type: "ping", id}`, the link answers `{type: "pong", id}`.
  - Shown by: `examples/notes-sync`, `examples/greenhouse-sensor`,
    `examples/build-worker` (a small hub of their own in `examples/kit/`).
  - Lives in: `talos/src/talos-machine-link/`, tests in its own `tests/` and
    each example's `tests/`, all run by its `check.sh`.
- **`talos-relay`** (not created). The hub between devices and viewers, by
  owner (talos: the server, between machines and pages). It carries messages
  without reading them; talos reads them and tells it what to do. Runs on
  Bun's sockets (a known limit).
  - In: each socket as it opens, already checked by the program (a device
    with its id and owner; a viewer with its owner, when its sign-in expires
    and when its check began); each owner's device list, with a read number;
    sign-outs and removals with their times; a device's new name; and, per
    message the program has read: keep a report field, keep a feed's entries
    (with the program's merge), end a feed, send to a device or to viewers,
    remember or take back a request id.
  - Out: each message a device or viewer sent, with who sent it; a device
    connected or disconnected, a viewer opened; what's kept, when asked.
  - Holds: open sockets by owner, a newer device connection replacing the
    older; per-socket budgets, checked before anything is parsed; each
    viewer's backed-up send queue and its cap; the keep-alive timer, silence
    and sign-in expiry; remembered request ids, capped per viewer; per
    device, its last report (shown while offline), its live report and its
    feeds; the coalesced device-list send.
  - Will be shown by: `examples/thermostats`, `examples/deliveries`,
    `examples/team-chat-bots`.
  - Will live in: `talos-server/src/talos-relay/`.
- **`talos-pairing`** (not created). Gives a new machine its key.
  - In: a machine's name, the code a person enters, who approved it.
  - Out: a machine key, or a pairing still waiting.
  - Will live in: `talos-server/src/talos-pairing/`, with the machine's half in
    `talos/src/talos-pairing/`.
- **`talos-loops`** (not created; built inside talos for now, in
  `talos/src/loops/`). Runs something on a schedule until a limit.
  - In: what to run each time (talos: send a session a message), a cron
    schedule, a limit (a number of runs or an end time), whether it can run
    now (talos: the session is free), and where to keep its loops and their
    history.
  - Out: each run as it comes due, sent or skipped (busy, couldn't read what
    to send, the machine was off), the next run, and when it's reached its limit.
  - Holds: reading cron, the run rules (late runs, limits, restarts, edits from
    the next run), and the history. Most of it is already free of talos:
    `cron.ts` doesn't touch it, and `loop.ts` only takes its types and limits
    from `talos-shared`, which the page uses too. `loop-page.ts` stays in talos.
  - Grows into: loop templates and tasks (docs/TASKS.md).
  - Will live in: `talos/src/talos-loops/`.
- **`talos-assignments`** (created). Moves tasks through a pipeline's steps,
  gives out each step's work as an assignment, and checks what comes back
  (docs/TASKS.md, 100–105). Every call is pure: a board in, the next board or
  a refusal out. The program keeps the board and passes in the time.
  - In: a pipeline (steps in order, each with a status of todo, in-progress
    or done, what a task needs to come in, rules for whoever works there,
    whether anyone works there, and whether its reports need checks or a
    decision); tasks; who gives out work and who takes it; reports.
  - Out: the next board, or a refusal with a fixed code (`no-such-task`,
    `no-such-step`, `no-such-assignment`, `taken`, `has-open-assignment`,
    `needs-confirm`, `not-worked`, `held`, `wrong-status`, `bad-report`,
    `invalid`) and what to fix; what's next (reports to look at, tasks to
    assign, tasks held); a briefing for whoever takes an assignment.
  - Holds: assignments as HL7 FHIR R5 Tasks, and only the status changes
    FHIR allows; reports held to a short shape (one summary, files, checks
    as pass/fail/skipped, a review's decision, notes; 4,000 bytes at most);
    one open assignment per task; a yes to move into a step with another
    status; two failed tries in a row at a step hold the task until a person
    releases it.
  - Calls: `createBoard`, `readBoard`, `addTask`, `moveTask`, `assign`,
    `startAssignment`, `reportAssignment`, `cancelAssignment`,
    `acceptReport`, `rejectReport`, `holdTask`, `releaseTask`, `addNote`, `whatsNext`, `briefingFor`,
    plus `readPipeline` and `REPORT_FORMAT`.
  - Shown by: `examples/bakery`, `examples/translations`,
    `examples/home-repairs`.
  - Lives in: `talos/src/talos-assignments/`, tests in its own `tests/` and
    each example's `tests/`, all run by its `check.sh`.
- **`talos-accounts`** (not created). Keeps several Claude logins and says which
  one a session should use, so talos can replace janus.
  - In: the saved logins (long-lived tokens), the switching rules (pin to one,
    or move at a % of the weekly or 5-hour limit, notify only, move back on
    reset).
  - Out: each account's usage and when it resets, and which account a session
    should use now, with the settings to start it on that account.
  - Holds: the logins, reading usage, the switching rules.
  - Needs from `talos-sessions`: extra settings for one session when it
    starts, and restarting a session with new settings while keeping its
    conversation, between turns.
  - Will live in: `talos/src/talos-accounts/`.
- **`talos-sign-in`** (not created). Signs people in.
  - In: a request.
  - Out: the signed-in person, or none.
  - Holds: GitHub sign-in and session cookies.
  - Will live in: `talos-server/src/talos-sign-in/`.

## `talos-utils`: general helpers (not created)

Helpers more than one module needs, like reading JSON safely, go in
`talos-utils`, so each has one owner.

- **Completely general.** Nothing in it knows about talos, sessions, machines or
  any module. Every helper would make sense in any program.
- **Stands on its own.** It depends on nothing else in talos, so it could become
  a package of its own.
- **Only once a second module needs it.** Until then a helper lives in the one
  module that uses it (DEV_RULES: inline until the second caller). When a second
  module needs the same helper, it moves to `talos-utils`.

## Not a module: `talos-shared`

`talos-shared` already exists, as a package. It's part of talos's specific
layer, not a module: it holds what talos's own programs share (the message
shapes between talos, the server and the page, the readers that check them,
limits and names). Modules never import it.

## Order

`talos-sessions` came first: it had the clearest edge, and the work in
[TASKS.md](TASKS.md) builds on it.
