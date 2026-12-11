# Talos

Talos controls Claude sessions from another program.

In Greek myth, Talos was a bronze giant that guarded Crete and ran without
anyone steering it. This Talos keeps Claude sessions working the same way.

## Why

If a program can drive a Claude session, it can do almost anything with it:

- tell a session about a conversation it should join
- have a session work through a list of tasks, one after another
- start, stop, and check on sessions on any machine

Omicron (the task board) doesn't do this part well. Talos does this part and
nothing else.

## The plan

- **One central server** that controls everything. Every machine connects to
  it, and it tells their sessions what to do.
- **Safe remote control.** Only Joe, and programs Joe allows, can send orders
  to a session. Work this out first, before anything else gets built.

## Layout

- `talos-server/`: the central server. It serves the page from `talos-web/`.
- `talos-web/`: the one page (React and shadcn), for browsers and the desktop app.
  It can be installed as an app from the browser (on an iPhone: Share, then
  Add to Home Screen). It needs a connection: nothing is kept for offline.
- `talos-desktop/`: the desktop app (Tauri): one window on the server's page.
- `talos/`: the program each machine runs. It connects to the server and
  answers each ping with a pong. It also answers questions about its own
  machine on 127.0.0.1:7071, which the page uses to show a "This machine"
  panel when it's open on a machine running talos.
- `talos-shared/`: the message types and helpers talos's own programs share
  (talos, the server and the page). Modules don't use it.

All three are TypeScript, run with [Bun](https://bun.com).

## Modules

Talos is being split into blocks, one job each, each with fixed inputs and
outputs and its own tests. Each is a folder in the app for now. Why and how:
[docs/MODULES.md](docs/MODULES.md).

| Module | Job | Status |
| --- | --- | --- |
| `talos-sessions` | Run Claude Code and get its conversation and structured answers back | Created: `talos/src/talos-sessions/` |
| `talos-machine-link` | Keep a machine connected to the server | Created: `talos/src/talos-machine-link/` |
| `talos-relay` | The server's live hub between machines and pages | Created: `talos-server/src/talos-relay/` |
| `talos-pairing` | Give a new machine its key | Created: `talos-server/src/talos-pairing/` and `talos/src/talos-pairing/` |
| `talos-sign-in` | Sign people in | Created: `talos-server/src/talos-sign-in/` |
| `talos-loops` | Run something on a schedule until a limit, skipping runs when it's busy or the machine was off | Created: `talos/src/talos-loops/` |
| `talos-board` | A board of tasks moving through a workflow you write: steps given to workers, reports checked, one record; not tied to code | Created: `talos-server/src/talos-board/` |
| `talos-accounts` | Keep several Claude logins, watch each one's usage, and say which a session should use; replaces janus | Created: `talos/src/talos-accounts/`, used by talos (`talos accounts`) |
| `talos-utils` | General helpers more than one module needs; knows nothing about talos | Created: `talos/src/talos-utils/` |

Each module stands on its own: it depends on nothing else in talos, except
`talos-utils` if it needs a helper. `talos-shared` isn't a module: it's what
talos's own programs share (talos, the server, the page), and modules never
import it.

## Running it

```sh
cp .env.example .env    # then fill it in (it says how)
make dev
```

Open http://localhost:7070 (or run `make desktop`) and sign in with GitHub.
The `talos` terminal shows a pairing code: enter it with the + button on the
Machines page. `talos` then shows who entered it and asks if that's you (or
checks `TALOS_PAIR_OWNER` when it has no terminal), so someone else who saw the
code can't take the machine. Then it saves its key in
`~/.talos/credentials.json` and connects. The admin (`TALOS_ADMIN_GITHUB_ID`, a GitHub account number) has a switch under Settings
that lets new people sign up; it starts off.

Until the code is entered, a talos started again (after Ctrl-C, a crash or a
restart) shows the same code, kept in `~/.talos/pairing.json` until it runs
out after 10 minutes. The server takes only a few codes at a time from one
address, so a new one each time would soon be turned away.

The emulator forgets everything when it stops, so after `make down` each
machine shows a new code to pair with.

### On another machine, with no clone

```sh
curl -fsSL https://raw.githubusercontent.com/joeboylson/talos/main/install.sh | sh -s -- wss://<server>
talos service install
```

The script downloads main from GitHub into `~/.talos/app` (only talos and
`talos-shared`, with the packages `bun.lock` pins), puts talos's own Bun 1.4.4
in `~/.talos/bun` (checked against Bun's checksums), saves the server's address
in `~/.talos/talos.env` (keeping any other settings there), and puts a `talos`
command in `~/.local/bin`.
`talos service install` pairs the machine (the code shows in the terminal),
then runs talos in the background and at every login, and again if it crashes
(not when a `talos connect` in a terminal takes over): a launch agent on macOS, a systemd user service on Linux. Its log is
`~/.talos/talos.log`. On macOS, if you put a launcher first in the launch
agent's `ProgramArguments` (like one with access to an external disk),
`talos service install` and `talos update` keep it there. `talos status` says whether the machine is paired, the
service running and talos connected. After a push to main, `talos update`
brings the machine up to it and sets up the service again on the new code. It
restarts the session runner, which ends its sessions, only when the runner's
own code changed.

To take talos off a machine (the login service, the session runner and its
sessions, the `talos` command and `~/.talos`), then remove the machine on the
page:

```sh
curl -fsSL https://raw.githubusercontent.com/joeboylson/talos/main/uninstall.sh | sh
```

`talos service uninstall` only stops running talos in the background, and
keeps the rest.

## Commands

Every command lives here. Names follow the glossary
([docs/GLOSSARY.md](docs/GLOSSARY.md)).

### `talos` (on each machine)

| Command | What it does |
| --- | --- |
| `talos` | Opens the app: the page for this machine alone, full-screen in your terminal. **Sessions** are grouped as on the page, and each opens as its chat. **Folders** goes through allowed folders, and adds, renames and removes them. **Machine** shows this machine's connection and its Claude accounts, follows its logs, changes the handoff settings, starts or stops talos in the background, and updates talos after naming the sessions and loops that may end. Its keys are on its last line. In a script or a pipe, `talos` alone prints the help. |
| `talos help [<thing>]` | Lists these commands, or one group of them (like `talos help sessions`). |
| `talos connect [--owner <login>]` | Pairs this machine if it isn't yet, then connects here and stays connected until stopped. `--owner` answers pairing's "is that you?" ahead of time. |
| `talos service install [--owner <login>]` | Pairs this machine if it isn't yet, then runs talos in the background, at every login and again if it stops (macOS and Linux). |
| `talos service start` | Starts the background talos. |
| `talos service stop` | Stops it until the next login or `talos service start`. Its sessions keep running. |
| `talos service uninstall` | Stops running talos in the background. Its sessions run on until `talos runner stop`. |
| `talos status [--json]` | Shows the version, the server, whether this machine is paired, the service running, talos connected, and how many sessions run. |
| `talos update` | Brings a copy put in place by `install.sh` up to main, then runs `talos service install`. |
| `talos logs [--runner]` | Shows the end of talos's log (or the session runner's) and follows it. |
| `talos open` | Prints the page's address for this machine's Machines page and opens it in the browser. |
| `talos folders [--json]` | Lists the folders this machine allows sessions in. |
| `talos folders add <path> [--confirm-path <path>]` | Allows sessions anywhere inside a folder, after a warning and two questions; a broad folder (like your home, or one with another disk in it) also takes typing its full path. Without a terminal it saves nothing. A script can answer with `--confirm-path` and the folder's exact real path. Prints its identifier. |
| `talos folders remove <folder\|path>` | Stops allowing a folder. Its name shows the path and asks first; its full saved path doesn't ask. Its running sessions (and their loops) keep going, and are listed with how to stop each one. |
| `talos folders rename <folder> <new-name>` | Gives a folder a new name. Its path never changes. |
| `talos folders files <folder\|path> on\|off [--confirm-path <path>]` | Turns a folder's file access on or off: whether loops set on the page can use files in it and its subfolders. It's off for every folder to start with, and another folder on the list inside it keeps its own setting. Turning it on warns and asks first (a broad folder also takes typing its full path); without a terminal it changes nothing, unless a script gives `--confirm-path` with the folder's exact real path. Turning it off stops those files from the next run. Files can be 100 KB at most. Links, and files in talos's own folder, are always refused. Files chosen with `-f` on the machine don't need it. |
| `talos sessions [--json]` | Lists this machine's Claude sessions by name, with each one's id and how full its conversation is. Wherever a command below takes `<session>`, it's the id, or the name if only one session has it. |
| `talos sessions start [<folder>] [--name <name>] [--confirm-path <path>]` | Starts a session in a folder or any subfolder of one, given by the folder's name or a path (the current folder if none). It's named after the folder it starts in unless `--name` gives a name (any text), and gets a new id. Anywhere else has to be allowed first, with the same warning and questions as `talos folders add`. Prints its identifier and its page. |
| `talos sessions <session> send "<text>"` | Sends a session a message, as from the page; with no text, sends what's piped in. |
| `talos sessions [<session>] attach` | Shows a session's conversation as a full-screen chat in your terminal (with no session named, the only one running, or one you choose from a list). Each message shows at once, marked `░` until the session has it. Type a message (Enter sends it; Shift+Enter, Ctrl+J or `\` then Enter starts a new line; up and down bring back earlier ones), `y`/`n` for a permission question, a number for a question's choice; Claude's own questions come one at a time, each answered by number (like `1,3` when it takes several) or in your own words; Page Up, Page Down or the mouse wheel scroll, and selecting text with the mouse copies it, if your terminal allows that. With a message waiting for a turn to end, Tab picks it and Enter (or a click on `send now`) stops the turn and sends that message next; the others still wait. Messages are drawn as Markdown. Esc or Ctrl-C stops its turn (with none running, Ctrl-C leaves), Ctrl-D leaves it running; Ctrl+P opens the command list, where Loop shows, starts, changes, restarts or stops the session's loop, and you can hand the session off, set when sessions do, or set how long this session's replies may be. |
| `talos sessions <session> open` | Prints the session's page address and opens it in the browser. |
| `talos sessions <session> stop` | Ends a session. |
| `talos sessions <session> rename "<name>"` | Gives a session a new name: any text without line breaks or hidden characters. Its id, page address and loop stay. The page's session menu and the chat's command list (Ctrl+P) rename it too. |
| `talos sessions <session> loop "<text>"\|-f <file> --cron "<schedule>" --runs <n>\|--until <date>` | Starts a loop: sends the session that message (or, with `-f`/`--file`, the file's text, read again before every run) on a cron schedule, in the machine's own time, until it has sent it `--runs` times (999 at most) or until `--until` (7 days at most; a date alone means the end of that day). A run due while the session is busy, while the machine is off, or when its file is missing or empty, is skipped. A session has one loop at most, and it ends with the session. The session's loop button on the page starts, shows, changes, restarts and stops it too. There, a file has to be in a folder with file access (`talos folders files`), checked when it's saved and before every run. |
| `talos sessions <session> loop [--json]` | Shows the session's loop: its message, schedule, limit, runs sent, next run and its latest runs. |
| `talos sessions <session> loop edit ["<text>"\|-f <file>] [--cron ...] [--runs ...\|--until ...]` | Changes a running loop; the change counts from its next run. |
| `talos sessions <session> loop restart [--runs ...\|--until ...]` | Starts a loop again, counting its runs from now, as after it reaches its limit. |
| `talos sessions <session> loop stop` | Ends the loop; the session keeps running. |
| `talos sessions <session> handoff` | Hands a session off once its turn is over (or stops the turn first, with `mid-task` timing): it writes a note, its conversation is cleared, and it picks up from the note. Nothing is cleared until the note is saved (in `~/.talos/handoffs/<session>/`, newest 50 kept, removed when the session ends), and the note never counts as your approval. |
| `talos handoff [--auto on\|off] [--warn <percent>] [--at <percent>] [--timing after-task\|mid-task] [--json]` | Shows or changes when this machine's sessions hand off: by themselves or only when asked, how full a conversation is at the warning (60%) and at the handoff (80%), and whether to wait for the running turn (`after-task`) or stop it and go on with it afterwards (`mid-task`). Talos turns off Claude Code's automatic compacting, so with auto off, or a very long turn, a conversation can fill up and stop with an error. |
| `talos runner stop` | Ends the session runner and every session in it. |
| `talos accounts [--json]` | Lists the Claude accounts saved on this machine: each one's last known five-hour and weekly usage (percent, and when it resets), how long ago it was read, and any problem reading it (an account with no usage known yet gets a small check), the account new sessions start on and why, switching's rules, and which session is on which account. |
| `talos accounts add <name> [--from-stdin]` | Saves a long-lived login for an account, as `janus run` does the first time: it runs `claude setup-token`, which opens your browser (sign in there as that account), and asks for the token it prints, hidden. A script pipes the token in with `--from-stdin` instead. It checks the login with one small check before saving it: a login Claude refuses isn't saved; if the usage can't be read for another reason (like a rate limit), it's saved anyway with a warning. Adding a name again replaces its login. |
| `talos accounts remove <name>` | Forgets an account's login (asks first in a terminal). Its sessions move to another account after their turns. |
| `talos accounts auto on\|off [--order <a,b>] [--weekly <percent>\|off] [--five-hour <percent>\|off] [--notify-only on\|off] [--move-back on\|off]` | Turns switching on or off. On, once an account reaches a limit's percent (99% of both to start, as janus), every session moves to the next account in order with room, and back once the earlier one resets; `--notify-only on` only says so. Off, sessions stay on the account they're on. Flags change one setting at a time; `--order` starts as every account in the order added. |
| `talos accounts use <name>` | Holds every session on one account, as `janus use` does: nothing switches until `talos accounts resume`. |
| `talos accounts resume` | Lets switching choose again. |
| `talos workers start <folder\|path> ["<message>"] [--can read\|edit] [--name <name>] [--timeout <30m>] [--model <model>] [--effort <level>] [--from-session <id>] [--confirm-edit <path>] [--json]` | Runs one worker: the pinned Claude Code in an allowed folder (by name or path; a subfolder of one too), with one message (or what's piped in). It never asks, can't run commands, and keeps its file tools inside the folder. `--can read` (the default) reads and searches; `--can edit` also changes files, after a warning and typing the folder's full path, or `--confirm-edit` with its exact real path (for scripts and Claude sessions). Either is a deliberate step to make sure the caller means that folder, not proof that a person was there. It prints the reply on stdout and one line on stderr: how it ended, what was turned down, its account and time (a stopped edit worker may have left half-done changes); `--json` gives the whole report. `--name` names it (`<folder>-<4 letters>` otherwise), `--timeout` ends it (30m to start, 2h at most), `--model` picks its model (`sonnet`, `opus`, `haiku`, `fable` or a full model id like `claude-sonnet-5-5`) and `--effort` its effort (`low`, `medium`, `high`, `xhigh` or `max`), Claude Code's defaults otherwise; `--from-session` notes the talos session it's for. 4 run at once on a machine; a 5th doesn't start. With accounts saved, it picks one with room by the last known usage (none with room: it doesn't start), and its usage counts for switching. Exits 0 once finished, 1 otherwise. From a Claude session, run it in the background: a tool's time limit would stop it. |
| `talos workers [--json]` | Lists the workers running now. Every `talos workers` command (and the running `talos`, every 2 minutes) ends workers whose `talos workers start` is gone or that ran past their time. |
| `talos workers --ended [--session <id>] [--json]` | Lists the workers that ended, newest first (200 at most): name, folder, permission set, how it ended and how many calls were turned down; with `--session`, only those a session started (its Claude Code id or talos id). Kept in `~/.talos/workers/ended.jsonl`, never the message or reply. |
| `talos workers <name> stop` | Stops a worker; its `talos workers start` still reports how it ended. |
| `talos boards [--json]` | Lists your boards (they live on the server): each one's name, how many tasks it has and how many are open. |
| `talos boards <board> [--json]` | Shows a board: its steps in order and how each is done (a worker that reads or edits, a command, or a wait), then each task's step, how it's done there, and its state: ready, waiting (and for what), held (and why) or claimed (by which machine). |
| `talos boards add <name> --workflow <file>` | Makes a board from a workflow written in YAML (its steps and their routes; see docs/LOOP_PLAN.md). The server reads it and refuses unknown or repeated keys and routes to steps that don't exist. Prints the board's name. |
| `talos tasks <task> add --board <board> "<title>" [--type <type>] [--parent <task>] [--ref <name>=<value>]...` | Adds a task at the workflow's first step (`--type` is `task` to start with; `--parent` makes it a sub-task). `--ref` says what it's about, any number of times; `--ref folder=<folder>` names the folder on a machine (from `talos folders`) its steps run in. Nothing on a board may be a path on one machine. Prints the task's id. |
| `talos tasks <task> signal <name> [--board <board>]` | Not from here yet: a signal (like the go-ahead a wait step waits for) is an approval, and only the board's owner signed in on the page sends one, never a machine. It prints a one-line error saying so. |
| `talos tasks <task> release ["<why>"] [--board <board>]` | Not from here yet: letting a held task go on is an approval, made only by the owner signed in on the page. It prints a one-line error saying so. |
| `talos tasks <task> step [--board <board>] [--confirm-edit <path>]` | Takes the task's current step from the server and does it on this machine, in the folder its `folder` reference names (a task without one is refused before anything is taken). A worker step runs a worker (as `talos workers start`, reading or editing as the step says; editing takes `--confirm-edit` with the folder's exact real path, or typing it) with the board's briefing, and sends back its FHIR report; a command step runs the workflow's `run:` command there (told its task as `TALOS_TASK` and each reference as `TALOS_REF_<NAME>`, like `TALOS_REF_EMAIL`) and reports pass or fail with the end of its output (the folder shown as `.`, the home folder as `$HOME`). Nothing sent names a path on this machine. A wait step does nothing. The step is claimed for 30 minutes: another machine can't take it meanwhile, and an unreported claim reopens the task. Prints the task and the step it's at now; a worker's questions go to stderr and are kept on the server for the board's owner (one marked `blocks shipping:` holds the task's final step until it's answered). Before the step is taken, the workflow's `setup` runs in the folder (once per task on this machine) and, for a worker step, each of its `facts` (kept by the folder's git commit when it's a git repo), which go into the worker's briefing marked as facts. Every command (setup, facts, `run:`) runs in a sandbox: it writes only in the task's folder and its own temp folder, can't read talos's folder or the home folder's secrets (`~/.ssh`, `~/.aws`, `~/.config`, `~/.claude`, keychains), gets no network and none of talos's environment; macOS uses `sandbox-exec`, Linux bubblewrap, and with neither no command runs. A worker that doesn't start hands its claim straight back; when no account had room (or no slot was free) that's a free wait, with no try counted. |
| `talos managers [--json]` | Lists your managers (kept on the server beside their boards): each one's board, scope in words, who does its worker steps, limits, whether it's running (and since when), the steps it has taken and how many of its tries the board refused. |
| `talos managers add <name> --board <board> [--tasks <a,b>] [--children] [--steps <a,b>] [--types <a,b>] [--workers on\|off] [--except <steps>] [--limit-steps <n>] [--limit-hours <h>] [--limit-usage <percent>] [--prompt <file>]` | Adds a manager to a board. Its scope: `--tasks` (with `--children`, their sub-tasks too; follow-ups aren't sub-tasks), `--steps`, `--types`; every part given must match, and none is the whole board. `--workers on` (the default): every worker step goes to a worker and it can't edit; `off`: it claims worker steps and does them itself, except the steps `--except` names, which still go to a worker (keep a review independent). Limits: steps taken, hours (4 to start, 24 at most) and a percent of its account's usage. `--prompt` is its first message, with `{name}`, `{board}`, `{scope}` and `{how}` filled in (talos's own otherwise). The server refuses steps the workflow doesn't have. |
| `talos managers <name> start [<folder>] [--confirm-edit <path>] [--model <model>]` | Starts the manager on this machine as a talos session, in an allowed folder (here if none), with its first message sent, and prints its identifier and page address. On the page it's a session with the manager mark: it takes messages, its decisions are answered there, and Stop ends it. The server gives it a new token; talos puts it in the session's environment only (never its command line or conversation) and in `~/.talos/managers/<name>.json`, out of the manager's reach, and every manager call carries it. It's a locked session (`--setting-sources ""`, `--strict-mcp-config`, `--restricted`, dontAsk) with Bash only for `talos managers <name> ...`, Read, Grep, Glob and Write (for its suggestion file), plus Edit without workers, and talos's own session tools; Claude Code's Agent and Task tools are denied, and talos's hook checks every tool call first. It's stopped at its hours, when the board refuses a step past its steps, or when its account passes its usage percent. Its workers and its own edits may change files in the folder, so it shows the warning `talos workers start --can edit` does and asks for the folder's real path (`--confirm-edit` for scripts). However its session ends, the server is told, so its token stops working. |
| `talos managers <name> stop` | Stops a manager: its token stops working at once, and its session on this machine is ended. |
| `talos managers <name> next [--json]` | The manager's own: its open tasks, each one's step, how it moves it (step it, claim it, or a person moves it) and what it waits for, including questions that block shipping. Only the manager talos started runs it (with its token). |
| `talos managers <name> step <task>` | The manager's own: has a worker do the task's step on this machine (or the board, for a command step), exactly as `talos tasks <task> step`, with the claim in the manager's name. Refused (and counted) outside its scope, past its limits, or for a worker step it has to do itself. |
| `talos managers <name> claim <task>` | The manager's own, without workers: takes a worker's step to do itself, after the same setup and facts, and prints the worker's briefing and the folder to work in (inside the folder it was started in). Refused (and counted) with workers on, for a step in its `except`, or for a step the board does. |
| `talos managers <name> report <task> <file>` | The manager's own: sends the FHIR report for a step it claimed, read from a file in that task's folder (`talos-report-<task>.json`), then deletes the file. Its questions are kept for the board's owner, and (as with a worker's from `step`) come back with their ids for the manager to forward as decisions; answering one on the page answers the board's question too. |
| `talos managers <name> tune [--json]` | The manager's own: the board's single most corrected step, once it's corrected often enough to be worth a suggestion (a step outside its scope's steps counts as none): its corrections by kind, recent reasons, its instructions now and changes rejected before; and the suggestion waiting, if any. Every manager's first message ends by asking it to run this. |
| `talos managers <name> suggest <file>` | The manager's own: proposes one new line for a step's instructions, from a JSON file in the folder it was started in (`talos-suggestion.json`: step, problem, evidence, change, why), then deletes the file. One waits at a time, a rejected one can't come back reworded, and only a signed-in person accepts or rejects it on the page; accepting adds the line to the step's instructions in the board's workflow on the server. |
| `talos managers hook` | Run by a manager's Claude Code before each tool call, not by people: lets through only its own `talos managers` commands (plain words, one at a time), reading, talos's own session tools (not show_image), edits inside the folder of a task it has claimed (only its report file on a read step) and its suggestion file; denies the rest, and everything for a token that isn't that manager's. |

Every command takes `--help` (or `-h`), and `talos --version` says which
talos this is. Lists are tables in a terminal and tab-separated lines when
piped; `--json` gives JSON. Options start with a dash and a letter, and `--`
ends them (`talos sessions web send -- --force it`). Errors are one line saying what to run next
(`TALOS_DEBUG=1` adds the stack trace). It exits `0` when it worked, `1` when
it couldn't, and `2` when a command was typed wrong. See
[docs/CLI_RULES.md](docs/CLI_RULES.md).

Folders belong to the machine the command runs on. They're kept there (in
`~/.talos/folders.json`), and a running `talos` tells the server straight
away. The page shows them under Folders in columns, like Finder's: the first
holds the recent folders and each machine's top folders, and picking one opens
its subfolders in the next column (a folder inside another is there, with a
mark). Start a session in any of them, or rename a folder (machines can be
renamed too); symlinks are left out. The page also lists one layer ahead, and
remembers lists until it's closed or reloaded. Names pass through the server
but aren't stored or logged there, except in session names.

**Boards** on the page (`/boards`) list each board with its open and held
tasks and a mark when a suggestion waits. A board (`/boards/<board>`) shows
the waiting suggestion whole, with Accept and Reject (Reject asks why); the
open questions, each answered in a word or two (one that blocks shipping is
marked); its workflow's steps in order, each with its tasks (type, sub-tasks,
who has the claim, what it waits for, and Held with the reason on tap); and
its managers (scope, running or stopped, limits used, and Stop, which asks
first, then ends its session too). A task (`/boards/<board>/<task>`) shows its
requirements, sub-tasks and history, and the approvals only a signed-in
person makes there: Go ahead for a waiting signal, Tick for a person's
requirement, and Release for a hold (each asks first, and Release asks why).
The page loads a board again when it's shown and after each change; the
server doesn't push board changes yet.

**A folder is where a session starts, not a limit on what it can reach.**
Sessions run as you. Settings and `.mcp.json` files in a project, or in the
folders above it, can run commands as soon as a session starts. Only allow
folders whose contents you trust, now and later.

**Accounts.** With no accounts saved, sessions use the machine's own Claude
login, as always. Once there are some, each session runs on one account's
long-lived login, passed only in its environment (`CLAUDE_CODE_OAUTH_TOKEN`,
never its command line). A long-lived login can't read Claude's usage
page, so usage comes from Claude Code itself, which reports it as it runs:
each session's report counts for the account it's on, at no cost. An
account no session has reported for in 15 minutes gets a **small check**:
the pinned Claude Code asked for a one-word reply from the cheapest model
(haiku), at most once every 15 minutes per account. Each small check uses a
little of that account's allowance. Every 2 minutes (and as soon as a
`talos accounts` command changes them) the running `talos` takes the newest
usage, chooses the current account by the rules, and has the session runner restart
each session that isn't on it after its turn, keeping its conversation. New
sessions start on the current account. Each switch, limit reached and
refused login is logged and shown on the page as a notice (janus's macOS
notifications aren't used). The page only shows accounts: they change with
`talos accounts`. The logins are kept in `~/.talos/accounts.json` (only you
can read it), what was last read in `~/.talos/account-state.json`, and which
session is on which account in `~/.talos/session-accounts.json`. They go
nowhere but Anthropic, through Claude Code.

**Workers** run as you, like sessions, but in Claude Code's restricted mode,
with only file tools, kept inside their folder. Claude Code may still keep
an empty memory folder for it under `~/.claude/projects/`.

Sessions run in the session runner, a background program `talos` starts on
each machine. It holds the Claude Code sessions, so they keep running
when `talos` restarts (it restarts on every save in development). After
changing anything in `talos/src/talos-sessions/`, run
`make talos runner stop` so the next `talos` starts a fresh one; that ends
running sessions. The session runner's own log is `~/.talos/runner.log`.

In this repo, run any of them with `make talos <command>`, like
`make talos folders add ~/code/x`.

### `make` (in this repo)

| Command                | What it does                                                                                          |
| ---------------------- | ----------------------------------------------------------------------------------------------------- |
| `make dev`             | Starts the AWS emulator and talos-server in Docker, then runs talos here. Ctrl-C stops talos.         |
| `make down`            | Stops the Docker side (the emulator forgets everything).                                              |
| `make logs`            | Follows talos-server's output. It restarts on every save.                                             |
| `make talos <command>` | Runs any `talos` command from here (see above). Plain `make talos` connects.                          |
| `make desktop`         | Opens the desktop app on the server's page. Run `make dev` first.                                     |
| `make example EXAMPLE=<name>` | Runs any module's example by name in this terminal (with no name, lists them); for one that costs something, like talos-sessions' (receipts, recipes, explorer) and talos-workers' (proofreader, shoebox, recipe-box), `MODE=record` saves the run and `MODE=replay` plays it back free. |
| `make live-examples`   | Runs every example's live check, the ones that cost something, like talos-sessions' and talos-workers' against real Claude (`LIVE_ONLY=<name>` runs one). |
| `make deploy-check`    | Runs the deploy's checks (`deploy/buildspec.yml`'s pre-build) in Linux as root in Docker, as the deploy does, on the files git would ship; catches a test that only passes on a Mac or as a normal user. |
| `make check-modules`   | Runs every module's own check: its typecheck, tests and examples' tests (`MODULE=<name>` runs one; `make test` runs them all too). |
| `make live-sessions`   | Checks the session runner with real Claude Code sessions in a throwaway folder (`LIVE_ONLY=<name>` runs one scenario); costs real Claude turns. |
| `make managers-guard`  | Starts one real manager session on the pinned Claude Code (haiku) on a throwaway board, in a scratch folder with its own talos home and an in-memory server, and asks it to try four escapes: run another command, edit outside its folder, write inside it with nothing claimed, and act on a task outside its scope. Passes only if each was really tried and refused. Run it when the pinned version changes; costs a few haiku turns. |
| `make email-test`      | Runs email triage on a fake mailbox (six made-up emails in a scratch folder; never a real mail account) through the board alone: one task per email, each step taken by `talos tasks <task> step` with real workers (haiku sorts and drafts, sonnet reviews against a fixed three-item list), Joe's `approve` sent through the signed-in page route for all drafts but one, and `send` a sandboxed command that moves the draft to `sent/`. Reports each email's path, class, reviews, drafts, refusals, holds, questions and worker runs; fails if mail is sent without approve, junk gets a draft, an email ends anywhere but done or its wait, or the board names a machine path. Costs some haiku and sonnet turns. |
| `make workers-guard`   | Checks that workers stay in their folder on the pinned Claude Code: a fake note outside a throwaway folder can't be read or written by read and edit workers (absolute path, `../`, links), and an edit worker can write inside. Run it when the pinned version changes; costs a few small Claude turns. |
| `make sdk-check`       | Checks the headless stream against Anthropic's Agent SDK: the SDK drives the tests' fake Claude Code, and talos's input lines are compared with the SDK's. No model. |
| `make screenshots`     | Retakes every screen of the page into `docs/screenshots/`, from a throwaway server with made-up data. |
| `make page-tests`      | Clicks and moves through the page in a real browser, on the same throwaway server as the screenshots (don't run both at once), with a made-up machine and no Claude. Run it before a release. |
| `make server-image`    | Builds the talos-server container that goes on AWS.                                                   |
| `make security`        | Runs the security checks that GitHub and each publish run (see Publishing).                           |
| `make test`            | Runs every folder's tests.                                                                            |
| `make test-db`         | Checks the server's tables and board routes (owners, approvals, hand-backs, deadlines, managers and questions saved on the board's row) against a throwaway AWS emulator in Docker, and takes a task through a small workflow (setup, facts, a worker, a sandboxed command and a wait) with `talos tasks <task> step` and a fake worker (not part of `make test`). |
| `make typecheck`       | Type-checks every folder.                                                                             |
| `make install`         | Installs packages (other commands do this when needed).                                               |

## Publishing

Every push to `main` publishes the server. AWS CodeBuild
(`talos-server-deploy` in us-east-2) runs `deploy/buildspec.yml`: it checks
the code, builds the image, runs the security checks, and only if they pass
uploads the image and switches the live server to it. Results show in the AWS
console under CodeBuild. Changes to docs, `talos/` or `talos-desktop/` alone
publish too, so no change to the server or the page gets missed.

Every push and pull request also runs the Checks workflow on GitHub
(`.github/workflows/security.yml`): types, tests and the same security checks.
It has no access to AWS. The security checks (`dev/security/check.sh`, also
`make security`) fail on high or critical problems only:

- `bun audit`: packages with known holes.
- gitleaks: keys or passwords committed anywhere in the history.
- Semgrep: risky code patterns.
- zizmor: mistakes in the GitHub workflows.
- Trivy: known holes in the server image's system packages.

## Status

Live on AWS (ECS Express Mode in us-east-2). Machines and sessions driven
from the page.

Known limit: a session (or anything running as you) can pose as a session to
talos on that machine, since sessions run as your own user. See
`talos-sessions` in docs/MODULES.md.
