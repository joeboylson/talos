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
    start a session in a folder under the caller's own id for it (with a name
    to show, and any extra env for it alone, like the login it runs on, kept
    out of its command line; or locked: only the tools it's given and the
    ones it allows, none of the machine's settings, hooks or MCP servers,
    its file tools kept in its folder, nothing asked, settings of its own
    under the module's, env of its own kept across restarts, a model, and a
    time after which it's stopped), rename it (its id stays), send it a message with any images (one per
    turn, waiting while a turn runs), send a waiting one now by its id (it
    stops the turn and goes in next), hand it off, read and set when
    sessions hand off, interrupt its turn, answer a
    permission question it waits on (allow or deny), answer Claude's own
    questions (one answer for each), set how long its replies may be,
    restart it on new extra env (like another login) carrying on its
    conversation, once its turn and any handoff are over (the last env asked
    for wins; one that can't start leaves it on its old env, with a
    `restart-failed` event), stop it, ask it for a kind of output, answer an open output by its id, list the sessions,
    follow events, and start, check or stop the session runner itself.
  - Out: results and refusals for each call; each session's state (from its
    stream), the path of the folder it started in, whether its mod's link is up or lost, whether its running
    turn was started by Claude Code on its own, its asks
    (state and latest answer per kind), its open outputs, the newest output
    of each kind that keeps it, what its Claude Code reported about its
    usage limits (a `usage-limits` event: each limit by Claude Code's own
    name, like `five_hour` and `seven_day`, with its percent used, 0–100,
    and when it resets, from Claude Code's `rate_limit_event`), its conversation as
    entries in conversation order (outputs and dropped markers included),
    how full its conversation is and how far a handoff has got, the handoff
    settings, its waiting messages (each with its id), the permission questions it waits on (each with
    its tool and all it would do, unless that's too big to show, or Claude's own questions and their
    options), notices like a dropped answer, and each
    waiting message given back (with the request id it was sent with) when
    an interrupt means it won't go in.
  - Also, for a program that runs Claude Code itself (talos: its small
    check of an account's usage): `findPinnedClaudeCode(home)` (the pinned
    Claude Code's path, pinned first if need be; null when the machine
    hasn't that version) and `buildSessionEnv(env, extra)` (an environment
    without Claude Code's session marks, plus the extra).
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
    `quarantine.log` (dropped items' data, moved to `quarantine.log.1` once full), `handoff.json` (the handoff
    settings), `handoffs/<session>/` (each session's newest 50 notes, removed when it ends) and `session-groups.json` (what a runner that dies outright leaves to end).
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
    `retryWaitFor(failedAttempts, firstRetryMs, longestRetryMs)` is its
    doubling wait, for a program that picks its own (`retryWaitMs`).
  - Shown by: `examples/notes-sync`, `examples/greenhouse-sensor`,
    `examples/build-worker` (a small hub of their own in `examples/kit/`).
  - Lives in: `talos/src/talos-machine-link/`, tests in its own `tests/` and
    each example's `tests/`, all run by its `check.sh`.
- **`talos-relay`** (created). The hub between devices and viewers, by
  owner (talos: the server, between machines and pages). It carries messages
  without reading them; talos reads them and tells it what to do. Runs on
  Bun's sockets (a known limit).
  - In: each socket as it opens, already checked by the program (its own
    socket data, which `identify` turns into a device with its id and owner,
    or a viewer with its owner, when its sign-in expires and when its check
    began); a way to read an owner's device list, and the message the list
    is sent as; the report a device has before it says anything; the
    program's feed merge; sign-outs and removals (timed by the relay);
    optionally, a way to ask which open viewers have signed out, and which
    connected devices were removed, where the relay can't see (talos: on the
    other server process during a deploy); a
    change to a connected device's data (talos: its new name); and, per
    message the program has read: keep report fields, keep a feed's entries,
    end a feed, send to a device or to viewers, remember or take back a
    request id. Also close codes, a device keep-alive message, and limits.
  - Out: each message a device or viewer sent, unread, with its socket; a
    device connected or disconnected, a viewer opened (after its device
    list) or closed; a socket's handler failing, a device list that couldn't
    be read; whether a send to a device went (false when it isn't connected
    or Bun dropped it); what's kept, when asked.
  - Holds: open sockets by owner, a newer device connection replacing the
    older; per-socket budgets, checked before the program sees a message;
    each viewer's backed-up send queue and its cap; the keep-alive tick
    (`pingAll`, on the program's timer), silence, sign-in expiry and those
    sign-out and removal checks;
    remembered request ids, capped per viewer; per device, its last report
    (shown while offline), its live report and its feeds; each owner's
    device list from its newest read, and the coalesced device-list send.
  - Calls: `createRelay(options)` gives `websocketHandlers` (for
    `Bun.serve`), `pingAll`, `sendToDevice`, `sendToViewer`,
    `sendToViewers`, `deviceData`, `updateDevice`, `connectedDeviceIds`,
    `keepReport`, `liveReport`, `shownReport`, `keepFeed`, `endFeed`,
    `feedNames`, `feed`, `rememberRequest`, `takeRequest`,
    `refreshDeviceList`, `deviceList`, `signOut` and `removeDevice`; plus
    `RELAY_DEFAULTS`, `RELAY_CLOSES` and `steadyNow` (the clock a socket's
    `checkedAtMs` is on).
  - Shown by: `examples/thermostats`, `examples/deliveries`,
    `examples/team-chat-bots` (a small hub of their own in `examples/kit/`).
  - Lives in: `talos-server/src/talos-relay/`, tests in its own `tests/` and
    each example's `tests/`, all run by its `check.sh`.
- **`talos-pairing`** (created). Gives a new device its key (talos: a
  machine). Two halves, one on each side, each its own module with its own
  `index.ts`, since the device and the hub are separate programs. Neither
  knows the transport: talos carries them over its HTTP routes.
  - The hub's half. In: a device's name and where it asked from (talos: its
    address), the code a person types, who approved it (any shape the program
    likes), the limits (a code's lifetime, how many may wait in all and
    from one source), and where waiting pairings are kept (a store: list,
    find, add, and approve and take, each checked and changed in one step;
    talos: a DynamoDB table, so every server instance shares them). Out: a code to show; whether a pairing is waiting,
    approved (and by whom) or expired; and, once, the device's key
    (`<deviceId>.<secret>`). Refusals: `too-many-from-source`,
    `too-many-waiting`, `no-such-code`, `not-approved`.
  - Holds (hub): the rules on waiting pairings (expiry, checked on every
    read; the caps; approving once and collecting once, through the store's
    one-step changes); an in-memory store for one hub alone; the codes (8
    letters with no 0/O or 1/I, typed in any case, with or without the dash);
    making keys, and reading them back (device and pairing ids are only ever
    UUIDs; anything else is turned down unread). Talos keeps
    the database, the hash of each key's secret, the per-address and
    per-person attempt limits, the machine limit, naming and the log.
  - Calls (hub): `createPairings({ lifetimeMs, maxWaiting,
    maxWaitingPerSource, store, now? })` gives `start(deviceName, source)`,
    `check(pairingId)`, `approve(typedCode, approver)` and
    `collect(pairingId)`, each answering later (a promise); plus
    `createMemoryPairingStore`, `createDeviceKey`, `formatDeviceKey` and
    `parseDeviceKey`.
  - The device's half. In: the hub's three calls (`start`, `check`,
    `collect`), which hub it is, the device's name, a place to keep the code
    being waited on (`read`, `save`, `forget`), how often to check, and the
    owner's yes or no to whoever entered the code. Out: the key the hub gave,
    with who approved it, or `not-confirmed`; the code to show, still waiting,
    and a code that ran out.
  - Holds (device): showing the kept code again after a restart (same hub and
    name, until it runs out), checking until it's entered, a new code when one
    runs out, asking the owner before any key is collected, and forgetting an
    entered code once the owner says no or the key is collected (a failed
    collect keeps it, to try again).
  - Calls (device): `pairDevice(options)`.
  - Shown by: the hub's half, `examples/tv-sign-in`, `examples/office-printers`,
    `examples/lab-scales`; the device's half, `examples/cli-login`,
    `examples/kiosk-restart`, `examples/baby-monitor` (a small hub of their own
    in `examples/kit/`).
  - Lives in: `talos-server/src/talos-pairing/` (the hub's half) and
    `talos/src/talos-pairing/` (the device's half), tests in each one's own
    `tests/` and each example's `tests/`, all run by each one's `check.sh`.
- **`talos-loops`** (created). Runs something on a schedule until a limit.
  - In: where to keep the loops (a folder), how to read a kept job (the
    program's own shape; talos: the message to send), and an optional step
    before every write (talos: check that `~/.talos` is this user's own).
    Each loop is a name, a job, a cron schedule, a limit (a number of runs,
    or an end time) and when it started. At each check: whether each loop
    can run now (ready, busy, or gone; talos: the session is free, busy, or
    ended), and what to run (talos: send the session the message), which
    answers ran, busy or unreadable.
  - Out: each check's runs, per loop: ran or skipped (busy, unreadable,
    missed while nothing was checking), and ended once it reaches its
    limit; a loop that's gone, or one that failed (its error, so the others
    still run); the next run; why a schedule or limit isn't allowed.
  - Holds: reading cron (local time; when the clocks go back, a fixed time
    like `30 1 * * *` runs once and any other schedule runs in both hours),
    the run rules (a run due over a minute ago was missed,
    counted once; at most 999 runs or 7 days; a restart counts from its new
    start; every check reads each loop again, so an edit counts from the
    next run), the checks over time (each starting after the last ends, from
    its time), and the files: one private file per loop, swapped in whole,
    and one history per loop that only the checks add to (a last line a
    crash cut off is dropped).
  - Calls: `parseCron`, `dueTimesBetween`, `loopProblem`, `checkLoop`,
    `nextRunMs`, `ranRunCount`, `hasLoopEnded`, `openLoopStore` (names, read,
    save, remove, removeAll, readHistory, addToHistory), `checkLoops`,
    `repeatChecks` (with a clock that can be a pretend one), plus
    `LOOP_LIMITS`. Talos converts its runs to `talos-shared`'s words (sent,
    machine-off, unreadable-file) for the page and `--json`; a talos test
    fails if `talos-shared`'s limits drift from `LOOP_LIMITS`.
  - Stays in talos (`talos/src/loops/`): the talos command, attach's menu,
    the page's view and changes (`loop-page.ts`), the message and its file
    checks, the text, and sending to a session.
  - Grows into: loop templates and tasks (docs/TASKS.md).
  - Shown by: `examples/study-plan`, `examples/photo-backup`,
    `examples/cafe-board` (a pretend clock in `examples/kit/`).
  - Lives in: `talos/src/talos-loops/`, tests in its own `tests/` and each
    example's `tests/`, all run by its `check.sh`.
- **`talos-board`** (created). Keeps a board of tasks moving through a
  workflow you write, gives out each step to a worker, and checks what comes
  back (docs/LOOP_PLAN.md). It took over `talos-assignments`. Every call is
  pure: a board in, the next board or a refusal out. The program keeps the
  board, runs any commands a workflow names, and passes in the time. It knows
  nothing about code: anything specific to one kind of work is a command in
  that workflow.
  - In: a workflow (steps with who works them: a worker, a command or a wait;
    routes; proof; requirements to tick; spinoff and pass limits; locks;
    a wait's deadline);
    tasks and sub-tasks (at most 3 levels) with references and requirements
    owned by workers or people; workers' reports (HL7 FHIR R5 Tasks);
    signals; a scope.
  - Out: the next board, or a refusal with a code and what to fix; a
    briefing for whoever takes a step; what a scope has to do next and what
    each task waits for; questions from reports (at most 5 a report, each
    held to the text limit and the machine-path check; never on the board,
    though the program may keep them); the most corrected step and one suggestion at a time.
  - Holds: one record of tasks, assignments, notes, claims, signals and
    suggestions; moves only along a step's routes; one hold system (two failed
    or refused tries in a row, or a wait past its deadline, hold a task until
    a person releases it); no machine paths in anything posted to it.
  - Calls: `readWorkflow`, `createBoard`, `addTask`, `taskOf`, `giveStep`,
    `applyReport`, `applyOutcome`, `skipStep`, `waitingFor`,
    `lateRequirements`, `signal`, `claim`, `unclaim`, `expireClaims`,
    `countTry`, `release`, `holdOverdue`, `durationMs`, `briefingFor`,
    `nextFor`, `inScope`, `corrections`, `topCandidate`, `suggest`, `accept`,
    `reject`, plus `DONE`, `REPORT_FORMAT`, `ASSIGNMENT_LIMITS`,
    `MODEL_ALIASES`, `EFFORT_LEVELS` and `FULL_MODEL_ID`.
  - Shown by: `examples/bakery-orders`, `examples/support-queue`,
    `examples/hiring`.
  - Used by talos: the server keeps each board (`talos-server/src/board-routes.ts`,
    one DynamoDB row per board, saved only onto the version it read) and
    gives its steps to machines (holding waits past their deadline, on a
    sweep every 5 minutes too); `talos boards` and `talos tasks` on a
    machine take and do them, running the workflow's commands in a sandbox
    (`talos/src/boards/sandbox.ts`). Managers are talos's too, not the
    module's: the server keeps each board's managers and its questions beside
    the board on its row (`managers.ts`, `manager-routes.ts`,
    `board-questions.ts`), checks every manager call against the manager's
    scope (`inScope`, `nextFor`) and way of working, and `talos managers`
    starts a manager as a locked `talos-sessions` session with its own
    tools, a token and a hook (`talos/src/managers/`). By design the server
    checks a manager's scope only on calls that carry its token: a call with
    just the machine's key is the machine itself, which may start the
    manager again or work any task on the board. Keeping a manager to its
    own commands is the machine's job (`talos/src/managers/manager-rules.ts`,
    the tool rule and the hook). Suggestions use the
    module's `topCandidate`, `suggest`, `accept` and `reject` on the server
    (`talos managers <name> tune|suggest`, and the page's accept and
    reject routes).
  - Lives in: `talos-server/src/talos-board/`, tests in its own `tests/` and each
    example's `tests/`, all run by its `check.sh`.
- **`talos-accounts`** (created). Keeps several Claude logins and says which
  one a user should use (talos: a session), so talos can replace janus.
  Every choice is pure: usage and the time in, an account out. It stores
  nothing: the program keeps the logins and hands them in.
  - In: the saved accounts (a name and a long-lived login, from
    `claude setup-token`); the switching rules per user (pin to one, or a
    switch through accounts in order that moves at a percent of any usage
    limit, or only notifies, and moves back once an earlier one resets), with
    the limit names the usage reader reports, so a misspelled one is refused; a
    usage reader (a function, so tests and examples use fakes); the last
    usage known; the account the user is on now; the time.
  - Out: each account's usage (percent and reset time per limit), the last
    known when a read fails, with why (any login in it hidden); the accounts
    whose login was refused, for the program to leave out of the choice (an
    account with no usage known counts as having room); which
    account a user should use now and why (`pinned`, `first-with-room`,
    `has-room`, `moved`, `moved-back`, `notify-only`, `all-at-limit`,
    `no-account`); every limit reached, and which are new since the last
    choice; the start settings for an account (its login in
    `CLAUDE_CODE_OAUTH_TOKEN`, for the environment only, never the command
    line).
  - Holds: the switching rules and reading them, reset handling, and two
    Claude usage readers. `claudeCodeUsageReader({ run })` runs Claude Code
    on the account's login (`run(env)` is the program's: which Claude Code,
    a tiny prompt with `--output-format stream-json --verbose`, a time
    limit; it returns the stdout lines) and takes the last usage it reports
    (its `rate_limit_event`, read by `readClaudeCodeRateLimit`: utilization
    0–1 as a percent, `resetsAt` in seconds, `five_hour` and `seven_day` as
    `five-hour` and `weekly` per `CLAUDE_CODE_LIMIT_NAMES`, other windows
    left out); a result marked as an error with a 401 or authentication
    message is a refused login. It works with any login, and each read uses
    a little of the account's allowance. `claudeUsageReader({ fetch })`
    asks the endpoint Claude Code's `/usage` reads (undocumented, so it may
    change); it needs a login with the profile and usage scopes, which a
    `claude setup-token` login hasn't (it answers 429), so it suits only
    logins made another way.
  - Calls: `chooseAccount`, `newHits`, `checkUsage`, `readRules`,
    `claudeCodeUsageReader`, `readClaudeCodeRateLimit`,
    `claudeUsageReader`, `readClaudeUsageAnswer`, `startSettings`,
    `limitsHit`, `windowAt`, `hideLogins`, plus `CLAUDE_LIMITS` and
    `CLAUDE_CODE_LIMIT_NAMES`.
  - Needs from `talos-sessions`: extra env for one session when it starts
    (done: `start(..., { env })`), and restarting a session with new env
    while keeping its conversation, between turns (done:
    `restart(sessionId, { env })`).
  - Used by talos: `talos accounts` keeps the accounts and the machine's
    switching rules (`talos/src/accounts/`), and the running talos chooses
    the current account and moves sessions to it. Talos reads usage from
    its sessions' reports (talos-sessions' `usage-limits` event) and, for an
    account none has reported for in 15 minutes, a small check through
    `claudeCodeUsageReader`.
  - Shown by: `examples/night-batch`, `examples/usage-board`,
    `examples/ci-runners`.
  - Lives in: `talos/src/talos-accounts/`, tests in its own `tests/` and each
    example's `tests/`, all run by its `check.sh`.
- **`talos-workers`** (created). Runs Claude Code once: started in a folder
  with one message, it works to the end without asking anyone, gives its
  final reply, and is gone. Nothing is shown or kept while it runs.
  - In: which Claude Code to run, the folder, the message (sent on its input,
    which is then closed), the tools it's offered and those of them allowed
    (`READ_TOOLS`: Read, Grep, Glob; `EDIT_TOOLS`: those plus Edit, Write and
    NotebookEdit, allowed), its whole environment (like the login it runs
    on), a time limit, and optionally Claude Code settings, a model, an
    abort signal and a call with its process group once it's started.
  - Out: how it ended (`finished`, `stopped` or `not-started`) and why
    (`timeout`, `limit`, `login`, `crash`, `killed`, `no-claude`); its final
    reply; each call turned down (the tool, what it would have done cut to
    200 characters, and Claude Code's reason); the tools offered; the usage
    Claude Code last reported (each limit by its own name, like `five_hour`,
    percent used 0–100 and when it resets); how long it ran; and, when it
    stopped with no result, the end of its error output.
  - Holds: the arguments (always `--restricted`, which keeps the file tools
    inside the folder, refusing absolute paths, `../` and links out, and
    ignores the machine's and the folder's own settings; `dontAsk` with no
    permission prompts, so anything not allowed is turned down; no setting
    sources, no MCP servers, no saved conversation; auto-memory off through
    `--settings`); the outcome rules (finished only on a result that isn't an
    error; an error with a 401 is `login`, a usage limit `limit`, else
    `crash`; no result is the timer's `timeout`, the abort's `killed`, or a
    rejected `rate_limit_event`'s `limit`); reading the stream while keeping
    only the last result, the last usage and the newest error tool results
    (lines over 4 MB skipped); its own process group under an open-file
    limit, ended whole on a timeout, an abort, a usage limit, or when it
    won't exit after its result.
  - Calls: `runWorker(input)`, `workerArgs({ set, settings, model })` (the exact
    arguments), `readWorkerStream(lines)` (the pure reading, for recorded
    output), plus `READ_TOOLS`, `EDIT_TOOLS`, `DEFAULT_SETTINGS` and
    `WORKER_LIMITS`.
  - Known limit: what keeps it in its folder is Claude Code's `--restricted`.
    `make workers-guard` checks that on the pinned version (read and write
    outside, by absolute path, `../` and links, and Claude Code's own
    settings inside), and should be run again whenever that version changes.
  - Shown by: `examples/proofreader`, `examples/shoebox`, `examples/recipe-box`
    (recorded runs replayed through `runWorker` by a stand-in for Claude Code,
    in `examples/kit/`).
  - Lives in: `talos/src/talos-workers/`, tests in its own `tests/` and each
    example's `tests/`, all run by its `check.sh`.
- **`talos-sign-in`** (created). Signs people in with GitHub and keeps them
  signed in with a session cookie.
  - In: a request; the site's origin, a signing secret, cookie names and
    lifetimes; the GitHub app (id, secret, callback, User-Agent, and a fake
    GitHub's addresses for tests); where sign-ins are kept, as functions
    (find one, save a new one only if none is there yet, in one step, saying
    whether it saved, end a sign-in's sessions: add one to its sign-out count
    in one step); who may join (asked only for a sign-in seen
    for the first time); where to send the browser once signed in or turned
    away; and, optionally, a logger and what to do on a sign out.
  - Out: the signed-in person (person id, sign-in id, name, when the session
    ends, and the sign-out count it was made under), or none; the
    redirects and cookies of signing in and out; a sign out, to the program.
  - Holds: the GitHub round trip (the state in a cookie, checked in constant
    time before GitHub is asked anything, and the code swapped for GitHub's
    permanent account number); one person per account, even when its first
    two sign-ins come at once; session tokens signed with the secret, which
    count only before they expire and while their sign-in still exists,
    belongs to the same person and hasn't signed out since; trusted requests
    (a session and the site's own Origin); cookies that are HttpOnly,
    SameSite=Lax, Path=/, and on https Secure and `__Host-`.
  - Calls: `createGithubSignIn(options)` gives `startSignIn`,
    `finishSignIn`, `signOut`, `readPerson` and `readTrustedPerson`;
    `createSessions(options)` gives only the reading (plus making and ending
    a session cookie). Also `buildGithubSignInId`, `createSessionToken`,
    `cookieName` and `GITHUB_URLS`.
  - Shown by: `examples/book-club`, `examples/bake-sale`,
    `examples/lending-desk` (a fake GitHub, a pretend browser and a small
    site of their own in `examples/kit/`).
  - Lives in: `talos-server/src/talos-sign-in/`, tests in its own `tests/`
    and each example's `tests/`, all run by its `check.sh`.

## `talos-utils`: general helpers (created)

Helpers more than one module needs, like reading JSON safely, go in
`talos-utils`, so each has one owner.

- **Completely general.** Nothing in it knows about talos, sessions, machines or
  any module. Every helper would make sense in any program.
- **Stands on its own.** It depends on nothing else in talos, so it could become
  a package of its own.
- **Only once a second module needs it.** Until then a helper lives in the one
  module that uses it (DEV_RULES: inline until the second caller). When a second
  module needs the same helper, it moves to `talos-utils`.
- **Holds now:** `withOpenFileLimit` (start a command under a cap on open
  files), used by `talos-sessions` and `talos-workers`. Lives in
  `talos/src/talos-utils/`, tests in its own `tests/`, run by its `check.sh`.

## Not a module: `talos-shared`

`talos-shared` already exists, as a package. It's part of talos's specific
layer, not a module: it holds what talos's own programs share (the message
shapes between talos, the server and the page, the readers that check them,
limits and names). Modules never import it.

## Order

`talos-sessions` came first: it had the clearest edge, and the work in
[TASKS.md](TASKS.md) builds on it.
