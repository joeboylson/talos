# Glossary

The words Talos uses, in the code, the page, the `talos` command and these
docs. Use these and no others.

## Things

- **person**: someone who uses Talos. A person can have several sign-ins.
- **sign-in**: one way a person gets in, like a GitHub account
  (`github-id:34290408`, by GitHub's permanent account number). Tailscale
  sign-ins come later.
- **sign-in session**: a person signed in on one browser, held in a session
  cookie for up to 7 days. Signing out everywhere ends all of a sign-in's.
  Not a Claude Code session.
- **admin**: the one person named in `TALOS_ADMIN_GITHUB_ID`. Only the
  admin sees settings.
- **machine**: a computer running `talos`, belonging to the person who paired
  it. Nobody else can see or use it.
- **pairing**: how a machine joins: `talos` shows a **pairing code**, its
  owner enters it on the page.
- **machine key**: the secret a machine gets when it's paired and uses every
  time it connects.
- **folder**: a folder on a machine that its owner allows sessions in, and in
  every subfolder. It's only where sessions start, not a limit on what they
  can reach. Only `talos` on that machine can add or remove one; the page can
  open and rename it. Every folder on the list is a **confirmed folder**: its
  owner allowed it after a warning, or it was listed before there was one.
- **file access**: whether loops set on the page can use files in a folder and
  its subfolders. Off for every folder until its owner turns it on, on that
  machine, after a warning. Another folder on the list inside it keeps its own
  setting. Links and talos's own folder are always refused.
- **broad folder**: a folder likely to hold personal files, downloaded
  projects or other disks, like a home folder or a disk. Allowing one takes
  an extra step. The list of them can't catch everything.
- **subfolder**: any real folder inside a folder, however deep (never a
  symlink). It has no identifier, because its name can be anything.
- **place**: where to list or start: a folder and the subfolders down to it.
- **recent folder**: a folder or subfolder a session started in, from the page
  or the terminal. Each machine keeps its latest five, after their sessions
  end too. Folders shows the latest five from all the machines at the top,
  without any that are no longer allowed.
- **top folder** and **nested folder**: a folder no other folder on its
  machine holds, and one inside another (on the same machine). Folders shows
  the top folders in its first column; a nested folder shows inside its
  parent's column, with a mark, and opens as a step under it.
- **column**: on Folders, one picked folder's subfolders, beside the column it
  was picked in. The first column holds the recent folders and the top
  folders. Picking a folder closes the columns after it and opens its own; the
  address is always the deepest picked folder's. A phone shows three columns
  and a wider screen five, the newest ones, and the **pager** moves back and
  forth along the rest.
- **loading ahead**: the page listing one layer more than it shows, so the
  next click shows at once.
- **recent session**: a session opened on the page in this browser, newest
  first. **Quick switch**, the button at the top of the page, goes through
  them: each press picks the next, and the pick opens after a short pause.
- **session**: a Claude Code conversation that `talos` runs in a folder,
  headless. Its state, as its stream says, is **starting**, **ready** (`idle`
  in code), **working**, or **needs you** (a permission question to answer,
  or an open question waiting for its answer).
- **session id**: a session's key, a UUID made when it starts. It never
  changes, so it's what the page address, the identifier, its loop and its
  handoff notes go by.
- **session name**: what a session is called where people see it: any text
  without line breaks or hidden characters like zero-width ones (spaces and
  `@` are fine), 100 characters at most. It starts
  as what was typed, or the folder it started in, and **rename** changes it.
  Two sessions can have the same name.
- **link lost**: a session whose mod is gone. It keeps running and takes
  messages, but talos's tools and asks don't work in it.
- **call details**: every part of a tool call waiting for permission, shown
  whole to whoever may allow it. A call whose details can't all be shown can
  only be denied.
- **self-started turn**: a turn Claude Code starts on its own, not from a
  message: a sub-agent's, a background task's notice, a scheduled wake-up.
  It's shown as such and never taken for the person's.
- **entry**: one thing in a session's conversation: a message someone sent
  (with any images), text Claude wrote, a tool Claude ran, an output the
  session sent in a prose turn, or a dropped marker.
- **position**: an entry's place in its session's conversation, counted by the
  session runner as it reads it. Every side keeps entries in that order and
  trims the oldest first, so an entry that arrives again lands in its place.
- **dropped marker**: an entry that stands in for an item that failed its
  check, holding only its kind and why. The item's data is kept aside in the
  **quarantine file** on the machine, never sent on.
- **status**: a session's structured state (working, waiting, done, stuck) plus
  a one-line note, filled in when someone presses "ask for an update". It's a
  kind talos asks for; the session reports it by calling the report_status tool.
- **decision**: a question a session asks its owner while working, with two to
  four choices. It's an optional output, with an id. The page shows it as
  buttons; a click is answered by its id, and the owner can also type their own
  answer. It lasts one turn.
- **shown image**: an image a session puts in its conversation with its
  show_image tool. The machine keeps a copy as it was then, each session's
  newest 50, until the session ends. The page asks for a copy by its id, never
  for a file. It needs no file access.
- **progress**: how far a session's work has got, as it reported it: **bars**
  (each one's parts are done, in progress or not started), counts and notes.
  The session sends numbers; talos draws the bars and adds the time. The
  newest stays above the conversation, and is **old** once a later run of the
  session's loop has ended without one.
- **reply length**: how long a session's final reply each turn may be, as a
  **level** from 1 (15 words) to 10 (no limit). A new session starts at 5. A
  reply may go a tenth over, and commands and code don't count. One that's too
  long is hidden and sent back for a **rewrite** in the same turn: the first at
  the same level, and each one after at the next level up. One that already
  fits the next level up is kept. If no rewrite is let through, the last reply
  shows again.
- **structured tool**: the tool a session calls to send an output of a kind
  (report_status, ask_decision, show_image, report_progress). Its own call isn't shown in the conversation.
- **Claude's questions**: what Claude Code asks the person with its own
  AskUserQuestion tool: up to four questions, each with options. They're
  answered together, by option or in the person's own words, or dismissed,
  which tells Claude no. They wait mid-turn, unlike a decision.
- **marks**: ░ (not started, or offline), ▒ (in progress) and █ (done, or
  ready). In order, they're Talos's logo, and they move while something loads.
- **attach**: follow a session's conversation in your terminal and type to
  it (`talos sessions <session> attach`).
- **app**: the page for one machine, full-screen in its terminal (`talos`
  alone). It shows only that machine, and runs the talos commands' own code.
- **command list**: what can be done to a session besides sending a message,
  opened with Ctrl+P in attach, or `a` in the app: its loop, asking for an
  update, its reply length, handing it off, the handoff settings, opening it on
  the page, and stopping it.
- **waiting message**: a message sent from the page while a session's turn
  runs, held by the session runner and sent once the turn is over, one per
  turn. Every page shows it, and so does attach. Its id names it.
- **send now**: stopping a session's running turn so one waiting message goes
  in next, from the page or attach. The others still wait.
- **interrupt**: stopping a session's running turn, from the page, Esc or Ctrl-C
  in attach. The session goes on taking messages. Waiting messages go back
  to the message box of the page that sent them.
- **restart**: running a session on a new Claude Code with new env (like
  another login), carrying on the same conversation. It waits for the
  running turn (and any handoff) to end; the session keeps its id, name and
  entries, and waiting messages go in after it. A new Claude Code that
  fails to start doesn't end the session: it starts again on its old env,
  and a `restart-failed` event says so.
- **context**: how much of what a session's Claude can hold its conversation
  fills, in tokens and as a percent.
- **handoff**: making room in a session without compacting it. It writes a
  **handoff note**, its conversation is cleared, and it **picks up** from the
  note. Nothing is cleared until the note is saved. Messages sent meanwhile
  wait. The note is only ever read as a file, so nothing in it counts as the
  person's approval. Talos turns off Claude Code's automatic compacting.
- **handoff settings**: when a machine's sessions hand off: **auto** (on or
  off), the **warning limit** and the **auto limit** (percents of the
  context), and the **timing**: **after-task** waits for the running turn to
  end; **mid-task** stops it, and the session goes on with it afterwards.
- **assignment**: one step's work on one task, given to a person or a worker,
  kept as a FHIR R5 Task. It's requested, in progress, then completed or
  failed (or cancelled). Its **report** is the finished Task, in a short fixed
  shape. A report's **findings** are things another task has to know; each
  names that task and reaches it as a note. Two failures in a row at a step **hold** the task until a person
  releases it (`talos-board`).
- **board**: one person's tasks and the workflow they move through, kept
  on the server and tied to no machine (`talos boards`). Their sign-ins and
  their machines use it; nobody else sees it.
- **claim**: a machine (or later a manager) taking a task's step for a
  while, 30 minutes on the server. Nobody else can take it meanwhile; a claim
  that runs out without a report reopens the task. A step's **lock** lets one
  claim at a time hold every step that names it.
- **task**: a piece of work on the board, worked by people, managers and
  workers. It can have **sub-tasks**, at most 3 levels deep, and can't finish
  until they do. Its **type** says what kind of work it is (not a **kind**).
  See [LOOP_PLAN.md](LOOP_PLAN.md) for the board's words that follow. They
  don't reuse **loop**, **run** or **kind**, which mean something else here.
- **workflow**: a board's steps and their routes: where a task may go from
  each step. It replaces "pipeline" (`talos-board`).
- **step**: one column of a workflow: who works it, its instructions, where a
  task may go next, and what proof it needs.
- **worker**: one Claude Code that talos starts in a folder (or a subfolder
  of one) with one message (`talos workers start`), to do one step. It runs
  to the end, never asks, and hands back its final reply. It isn't a session:
  the session runner and the page never see it, and it's gone once it ends.
  Not Claude Code's own sub-agents either. Each holds one of the machine's
  four **slots** while it runs; the **ended list** keeps who ran what and how
  it ended, never its message or reply. It was called an agent.
- **manager**: a talos session marked as a manager, started on a machine to
  work its scope of a board (`talos managers <name> start`). It shows on the
  page with the manager mark, takes messages and Stop like any session, and
  is stopped at its **limit** (steps taken, hours, or a percent of its
  account's usage). It is a **locked session**. Its **way of working** is **with workers** (each worker
  step goes to a worker; it can't edit) or **without** (it claims worker
  steps and does them itself, except the steps in its **except** list,
  which still go to a worker so a review stays independent). The board
  refuses, logs and counts anything it tries outside its scope or the wrong
  way. Its settings are kept on the server beside its board. Questions in
  its workers' reports come back to it to **forward** to the board's owner
  as decisions.
- **locked session**: a session that can do only what it's given: only its
  tools, none of the machine's settings, hooks or MCP servers, its file
  tools kept in its folder, and anything not allowed turned down without
  asking. Its own environment stays across restarts, and it can have a time
  after which it's stopped. Managers are locked sessions.
- **manager token**: what a manager proves who it is with: made by the
  server when the manager starts, given to its Claude Code in its
  environment and kept in talos's folder, which the manager can't reach.
  The server finds the manager from it, never from a name the manager
  types; stopping the manager ends it.
- **manager's hook**: talos's check before every tool call a manager makes
  (`talos managers hook`): only its own `talos managers` commands, looking
  around, talos's own session tools (not show_image), edits inside the
  folder of a task it has claimed (on a read step, only its report file),
  and its **suggestion file** (`talos-suggestion.json` at the top of its
  folder).
- **scope**: a manager's share of the board: some tasks (and their
  sub-tasks), some steps, some types. Every part given must match; none is
  the whole board.
- **question** (on a board): one a worker or a manager asked in a report
  (a note `question: ...`), kept beside the board for its owner to answer
  on the page. One that **blocks shipping** (`question: blocks shipping:
  ...`) holds its task's final step until it's answered. Not a session's
  decision, which lasts one turn, but a running manager **forwards** one
  as a decision, starting with its id (`q3: ...`): when its owner answers
  that decision on the page, the board's question is answered too, by them.
- **command step**: a step the board does itself by running the command its
  workflow gives it (run tests, merge, call a system). Its exit code says
  pass or fail.
- **fact**: something the board knows for certain and puts in a briefing:
  the output of a command the workflow names, run by the machine that takes
  a worker's step, and kept by the folder's git commit.
- **setup**: the command a workflow names for a machine to run in a task's
  folder before its first step there, once per task per machine.
- **sandbox**: where every workflow command (setup, facts, `run:` steps)
  runs: it writes only in the task's folder, can't read the home folder's
  secrets or talos's folder, and has no network. With no sandbox on a
  machine, no command runs there.
- **hand back**: a machine giving a claim back at once because it can't do
  the step (no folder, the worker didn't start). It counts as a failed try,
  except a **free wait**: no account had room, which costs no try.
- **deadline**: how long a wait step may wait (`deadline: 4h`). Past it the
  task is held and its owner gets a notice; a deadline never approves.
- **reference**: what a task is about, in its workflow's terms (a repo, a
  record id). Never a path on a machine: the board refuses those.
- **wait** and **signal**: a step the board holds a task at until something
  tells it to go on (the signal), like a person's go-ahead or sub-tasks
  being done. Waiting costs nothing and is never guessed at. A signal is an
  **approval**, like a release or a person's tick: only the board's owner,
  signed in on the page, gives one, never a machine.
- **requirement**: a checkable part of "done", with an **owner** who may tick
  it (a worker, a product, a person). A late change sends the task back.
- **spinoff** and **follow-up**: work found while doing a task. A spinoff
  blocks its parent until it's done; a follow-up doesn't.
- **hold**: a task stopped for a person after two failures in a row at a
  step, until a person releases it. One place counts the failures. Not an
  account **held** by hand.
- **suggestion**: one proposed change to a step's instructions (one new
  line), waiting for a person to say yes or no on the page. One at a time,
  and never a rejected one again. A manager proposes one when **tune** (`talos
  managers <name> tune`) shows a **candidate**: the board's single most
  corrected step, with its corrections. Accepting adds the line to that
  step's instructions in the board's workflow, on the server.
- **loop**: one message talos sends a session again and again (typed, or a
  file's text, read again before every run), on a
  **schedule** (cron, in the machine's own time), until its **limit**: a
  number of runs (at most 999) or an end time (at most 7 days after it
  starts). A session has at most one. It ends with its session, and can be
  edited or **restarted** while it runs, from the terminal or the page. On
  the page, its file has to be in a folder with **file access**, checked when
  it's saved and before every run. See [TASKS.md](TASKS.md) for where
  loops go next.
- **account**: a Claude login saved on a machine (`talos accounts add`), by
  name, that talos can run sessions on. It's a **long-lived login** from
  `claude setup-token`, handed to a session only in its environment. With no
  accounts saved, sessions use the machine's own Claude login.
- **usage limit**: how much of an account Claude lets it use in a while: the
  **five-hour** and the **weekly** limit, each a percent used and when it resets.
- **small check**: a one-word reply from the cheapest model, run on an
  account's login only to read its usage, which Claude Code reports as it
  runs. For an account no session has reported usage for in 15 minutes; it
  uses a little of the account's allowance.
- **current account**: the account a machine's new sessions start on, and
  the one switching moves its running sessions to (each **restarts** between
  turns on it, keeping its conversation).
- **switching**: the machine's rules for changing the current account by
  itself (`talos accounts auto`): the accounts in **order**, the percent of
  each usage limit that counts as reached, whether it only **notifies**, and
  whether it **moves back** once an earlier account's limit resets. An
  account picked by hand is **held**: nothing switches until resumed.
- **run**: one time a loop's schedule comes due. It's **sent**, or
  **skipped**: the session was busy, its file couldn't be read, or the
  machine was off (the last two logged as warnings). Its **history** lists every run.
- **permission set**: what a worker may use: **read** (read and search
  files, the default) or **edit** (also change them). Neither runs commands,
  and both keep the file tools inside the worker's folder.
- **turned down**: a tool call a worker tried that its permission set doesn't
  allow. It's refused without asking, and the report lists it.

## Programs

Name a program by where it runs and what it does. Don't call any of them a
"client": the page, `talos` and the session runner are each a client of
something.

- **server**: `talos-server`, the one central program, on AWS.
- **page**: the website the server shows (`talos-web`), in a browser or the
  desktop app.
- **talos**: the main program on each machine. It connects to the server and
  passes commands on to the session runner. It restarts freely (on every save,
  in development).
- **session runner**: the background program on each machine that keeps the
  sessions running, answers their mods and reads their conversations. It
  outlives `talos` restarts. In code, "runner" is short for it.
- **hook**: code Claude Code runs at set moments, such as before each tool
  runs and when a turn stops. talos's hooks are its mod's: through them the
  session runner allows or denies a tool, or keeps a turn going.
- **mod**: talos's plugin with code that runs inside every session's Claude
  Code. It tells the session runner what Claude Code is doing, gives the
  session talos's structured tools, and sends the session its messages. Its
  code lives in `talos-sessions/mod/`.
- **stream**: the JSON lines a session's Claude Code reads and writes when it
  runs headless (with no terminal): messages and control requests in, the
  conversation, each turn's end and permission questions out.
- **link**: the connection between a session's mod and the session runner.
  Over it the mod gets talos's tools and asks about each tool call and Stop,
  and sends a heartbeat so the runner knows it's alive.
- **check-in**: the mod's first word over the link when a session starts:
  which session, which Claude Code version, which snapshot.
- **snapshot**: a read-only copy of the mod the session runner makes when it
  starts. Sessions load the mod from it, so editing the mod's code never
  changes a running session.
- **pinned Claude Code**: the one tested copy of `claude` talos keeps in its
  home and runs every session with. It never updates itself; it's changed by
  hand.

## How talos is built

- **module**: a block of talos with one job, fixed inputs and outputs, and its
  own tests, used only through its `index.ts`. Named `talos-<job>`. See
  [MODULES.md](MODULES.md).
- **`talos-utils`**: general helpers more than one module needs. It knows
  nothing about talos and could stand on its own; a module may import it and
  nothing else in talos.
- **specific layer**: talos's own code that wires the modules together and
  decides what's talos-specific, such as which output kinds exist and their
  rules. It includes `talos-shared`, the package talos's own programs share;
  modules never import it.
- **output**: what a turn hands back. **Prose** is a session's ordinary
  conversation. A structured output has fixed fields, of a **kind** like status
  or decision.
- **optional output**: a structured output a session may send during a prose
  turn, like a decision, as its specific layer allows.
- **kind**: a type of structured output, defined by talos's specific layer:
  its fields and their check, which fields get sent into a session (and
  whether those may hold commands), its **choices field** (the list a click
  picks from), whether the session waits after sending one, and the request
  talos sends to ask for one. A kind can also save what its call points to first, and
  turn the call down if it can't (a shown image), and can keep its newest
  output in the session's summary (progress).
- **turn shape**: what a turn must hand back and what else it may send. A
  **prose turn** hands back prose and may send its optional outputs. An
  **asked-for turn** (like a **status turn**) is one talos starts to ask for a
  kind: only that kind's tool runs.
- **lane**: the rules for which turn shape a session is in, and the steps from
  asking for a kind to its answer.
- **pending output** and **open output**: an output's call was allowed and
  given an id (pending), then went through with that id (open). An open
  output that waits is a question; it closes when the person's turn after the
  one that asked it ends. Turns talos sends (an answer, an asked-for request)
  don't count, and only a turn's end counts.
- **ask** and **asks list**: asking a session for a kind. The asks list holds,
  per kind, where the latest ask stands (asking, answered, no response) and its
  latest answer.
- **settled**: a session's turn is over: its stream sent the turn's result.
  Talos sends into a session only then, one thing per turn: the person's
  waiting messages first, then its own text.
- **held answer**: a click on an open output's choice, kept until the session
  has settled, then sent as `Answer to <id>: <choice>`. The message is
  `answer-output`.

## Using a module

- **account**: one Claude login a session can run on. A machine can have
  several, and talos can switch a session between them.
- **usage limit**: how much of an account Claude lets be used in a window,
  as a percent, and when it resets: the **5-hour** limit (`five-hour`) and
  the **weekly** one. A limit past its reset time counts as empty.
- **switching rules**: which account a user uses (`talos-accounts`): a
  **pin** to one account, or a **switch** through accounts in order that
  **moves** at a percent of a usage limit (or, **notify only**, just says the
  limit was reached) and **moves back** once an earlier account's limit
  resets. A **user** is whatever runs on an account (talos: a session or a worker).
- **start settings**: what a user starts with to run on an account: the
  account's long-lived login, in its environment only.
- **home**: the folder a module keeps its own files in, handed to it by the
  program using it. Talos's is `~/.talos`; an example's is its `run/` folder.
- **plain calls**: how a program uses `talos-sessions` (`connectToSessions`,
  given its home and the script that runs its session runner): start (with
  any extra env for that session), send,
  sendNow, handOff, handoffSettings, setHandoffSettings, interrupt,
  answerPermission, ask, answer, stop, sessions, follow, and
  isRunning, ensureRunning and stopRunner for the session runner itself.
- **result**: what a plain call gives back: done, or a **refusal**, which holds
  a short fixed **code** a program can check (like `closed`; the list is in
  docs/MODULES.md) and a reason to show.
- **notice**: something the session runner tells a program didn't happen, like
  a dropped answer.
- **request id**: the id a page gives each thing it asks a session to do, so a
  refusal is shown on that page only (and a refused message's waiting copy
  goes). The server gives the machine an id of its own in its place.
- **folder check**: the program's rule for which folders a session may start
  in. It also makes sure the folder is there, and gives a reason if not.
- **kind** and **asked-for turn** belong to the module: any program passes its
  own kinds in, not only talos.
- **check script**: the one script inside a module that typechecks it and runs
  its tests and its examples' free tests (`check.sh`).
- **example**: a small program inside a module that shows how to use it for
  something that isn't talos, with its own data and tests. Each module has
  three, each from a different world (see EXAMPLES.md).
- **kit**: the helpers a module's examples share (`examples/kit/`).
- **view**: an example's pure part: what the screen shows for what's happened,
  and what to do for a key.
- **live**, **recording** and **replay**: the modes an example runs in. Live uses
  real Claude; a recording saves a live run; a replay plays one back with no
  Claude.
- **live check**: an example's check against a real run, by hand, since it
  costs Claude turns.
- **watchdog**: what stops an example's session runner when the example is gone.
- **device**, **viewer** and **owner**: the general words `talos-machine-link`
  and `talos-relay` use, since a module can't say machine, page or person. A
  device connects to a hub to report and take commands (talos: a machine); a
  viewer watches and sends commands (talos: a page); an owner is whose
  devices a viewer may see (talos: a person).
- **hub**: what devices and viewers connect to (talos: the server, through
  `talos-relay`).
- **code**, **approver**, **source** and **device key**: the words
  `talos-pairing` uses. A device shows a code; the approver is whoever
  entered it (talos: a person); the source is where a device asked from
  (talos: its address); the device key is what it gets (talos: a machine key).
- **kept feed**: something a hub must always have the latest of, sent again
  by a device after every reconnect (talos: the session list, each session's
  entries).
- **job**: what a loop runs each time, in `talos-loops`' words, in the
  program's own shape (talos: the message a loop sends). A run that ran is
  **ran** there (talos: sent); one due while nothing was checking is
  **missed** (talos: the machine was off); one whose job couldn't be read is
  **unreadable**; a loop whose job has nothing to run on any more is
  **gone** (talos: its session ended) and is removed.
- **device report**: what a device last told `talos-relay` about itself
  (talos: a machine's folders and sessions). Its live report is what it said
  on the connection it has now; its shown report is kept while it's offline.
- **device list**: an owner's devices as `talos-relay` sends them to that
  owner's viewers, with each one's report and whether it's connected (talos:
  the machine list).
- **remembered request**: a viewer's request sent on to a device under an id
  of `talos-relay`'s own, so the answer goes back only to that viewer.

## Identifiers

Every thing has an identifier: `talos:` and then kind and name pairs,
separated by colons, from the biggest thing to the smallest.

```
talos:machines                              all your machines
talos:machines:work-mac                     one machine
talos:machines:work-mac:folders:talos       a folder on it
talos:machines:work-mac:sessions:<id>      a session on it, by its session id
talos:settings                              the admin's settings
```

Kinds are plural (`machines`, `folders`, `sessions`). Names are lowercase
letters, numbers and dashes, and unique among their siblings: a person can't
have two machines called `work-mac`. A session goes by its session id
instead, since its name can be any text.

## The same shape everywhere

An identifier, a page address and a command name the same thing the same way.
Only the separator changes.

| Identifier                                | Page                        | Command                                      |
| ----------------------------------------- | --------------------------- | -------------------------------------------- |
| `talos:machines`                          | `/machines`                 | `talos machines` (page only, for now)        |
| `talos:machines:work-mac`                 | `/machines/work-mac`        | `talos machines work-mac` (page only, for now) |
| `talos:machines:work-mac` + ping          | the row's ping button       | `talos machines work-mac ping` (page only, for now) |
| `talos:folders`                           | `/folders`                  | `talos folders`                              |
| `talos:machines:atlas:sessions:<id>`      | `/sessions/atlas/<id>`      | `talos sessions <id or name> attach` (on atlas) |
| `talos:machines:atlas:folders:code`       | `/folders/atlas/code`       | `talos folders` (on atlas)                   |
| none: subfolders have no identifier       | `/folders/atlas/code/apps/web` | `talos sessions start ~/code/apps/web` (on atlas) |
| `talos:settings`                          | `/settings`                 | `talos settings` (page only, for now)        |

Actions (`ping`, `add`, `remove`, `rename`, `attach`) come after the thing they act on.
They're verbs, so they never appear in an identifier.

A command run on a machine is about that machine, so it leaves the machine
out: `talos folders add ~/code/x` on work-mac adds
`talos:machines:work-mac:folders:x`. The Folders page lists every machine's
top folders together in its first column, grouped by machine.

The server's own data routes live under `/api`, so they never clash with a
page address.
