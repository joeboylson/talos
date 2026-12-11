// Commands follow the same shape as identifiers and page addresses (see
// docs/GLOSSARY.md): talos folders ↔ /folders ↔ talos:folders.
// Each new command is added here, to `talos help`, and to the README.

export type Command =
  | { name: "connect" }
  | { name: "help"; topic?: string }
  | { name: "folders-list" }
  | { name: "folders-add"; path: string }
  | { name: "folders-remove"; nameOrPath: string }
  | { name: "folders-rename"; folderName: string; newName: string }
  // Whether the page may use its files.
  | { name: "folders-files"; nameOrPath: string; isOn: boolean }
  | { name: "sessions-list" }
  | { name: "sessions-start"; folder: string }
  | { name: "sessions-send"; sessionId: string; text: string | null }
  // No session name: choose one of those running.
  | { name: "sessions-attach"; sessionId: string | null }
  | { name: "sessions-open"; sessionId: string }
  | { name: "sessions-stop"; sessionId: string }
  | { name: "sessions-rename"; sessionId: string; newName: string }
  | { name: "sessions-handoff"; sessionId: string }
  // When every session on this machine hands off.
  | { name: "sessions-handoff-settings" }
  | { name: "sessions-loop-start"; sessionId: string; message: string }
  | { name: "sessions-loop-show"; sessionId: string }
  // No message: keep the loop's own.
  | { name: "sessions-loop-edit"; sessionId: string; message: string | null }
  | { name: "sessions-loop-restart"; sessionId: string }
  | { name: "sessions-loop-stop"; sessionId: string }
  | { name: "runner-stop" }
  | { name: "accounts-list" }
  | { name: "accounts-add"; account: string }
  | { name: "accounts-remove"; account: string }
  | { name: "accounts-auto"; isOn: boolean }
  // Held on it: nothing switches until accounts-resume.
  | { name: "accounts-use"; account: string }
  | { name: "accounts-resume" }
  // Running now, or with --ended, the ones that ended.
  | { name: "workers-list" }
  // No message: what's piped in.
  | { name: "workers-start"; folder: string; message: string | null }
  | { name: "workers-stop"; workerName: string }
  | { name: "boards-list" }
  | { name: "boards-show"; boardName: string }
  // The workflow comes from --workflow.
  | { name: "boards-add"; boardName: string }
  // The board comes from --board, or is found by the task's id.
  | { name: "tasks-add"; taskId: string; title: string }
  | { name: "tasks-signal"; taskId: string; signalName: string }
  | { name: "tasks-release"; taskId: string; why: string | null }
  | { name: "tasks-step"; taskId: string }
  | { name: "managers-list" }
  // Its settings come from flags.
  | { name: "managers-add"; managerName: string }
  // No folder: here.
  | { name: "managers-start"; managerName: string; folder: string | null }
  | { name: "managers-stop"; managerName: string }
  // The manager's own commands, run by its Claude Code.
  | { name: "managers-next"; managerName: string }
  | { name: "managers-step"; managerName: string; taskId: string }
  | { name: "managers-claim"; managerName: string; taskId: string }
  | { name: "managers-report"; managerName: string; taskId: string; file: string }
  | { name: "managers-tune"; managerName: string }
  | { name: "managers-suggest"; managerName: string; file: string }
  // Claude Code runs it before each of a manager's tool calls.
  | { name: "managers-hook" }
  | { name: "service-install" }
  | { name: "service-uninstall" }
  | { name: "service-start" }
  | { name: "service-stop" }
  | { name: "status" }
  | { name: "update" }
  | { name: "logs" }
  | { name: "open" }
  | { name: "unknown"; typed: string };

export type FolderCommand = Extract<Command, { name: `folders-${string}` }>;
export type SessionCommand = Extract<Command, { name: `sessions-${string}` | "runner-stop" }>;
export type LoopCommand = Extract<Command, { name: `sessions-loop-${string}` }>;
export type AccountsCommand = Extract<Command, { name: `accounts-${string}` }>;
export type WorkersCommand = Extract<Command, { name: `workers-${string}` }>;

export type BoardsCommand = Extract<Command, { name: `boards-${string}` | `tasks-${string}` }>;
export type ManagersCommand = Extract<Command, { name: `managers-${string}` }>;
export const isManagersCommand = (command: Command): command is ManagersCommand => command.name.startsWith("managers-");

export const isBoardsCommand = (command: Command): command is BoardsCommand => command.name.startsWith("boards-") || command.name.startsWith("tasks-");
export const isFolderCommand = (command: Command): command is FolderCommand => command.name.startsWith("folders-");
export const isSessionCommand = (command: Command): command is SessionCommand =>
  command.name.startsWith("sessions-") || command.name === "runner-stop";
export const isLoopCommand = (command: Command): command is LoopCommand => command.name.startsWith("sessions-loop-");
export const isAccountsCommand = (command: Command): command is AccountsCommand => command.name.startsWith("accounts-");
export const isWorkersCommand = (command: Command): command is WorkersCommand => command.name.startsWith("workers-");

// The help, grouped by task. `talos help <thing>` (or `talos <thing> --help`)
// shows the group its first word belongs to.
type HelpGroup = { title: string; topics: readonly string[]; commands: readonly (readonly [string, string])[]; examples: readonly string[] };
const HELP_GROUPS: readonly HelpGroup[] = [
  {
    title: "Run talos on this machine",
    topics: ["connect", "service", "status", "update", "logs", "open"],
    commands: [
      ["talos", "open the app: this machine's sessions, folders, logs and settings (in a script or a pipe, print this help)"],
      ["talos connect [--owner <login>]", "pair this machine if needed, then connect here until stopped"],
      ["talos service install [--owner <login>]", "pair if needed, then run talos in the background, at every login"],
      ["talos service start", "start the background talos"],
      ["talos service stop", "stop it (it starts again at the next login)"],
      ["talos service uninstall", "stop running talos in the background"],
      ["talos status [--json]", "show whether this machine is paired, running and connected"],
      ["talos update", "update to the latest talos, then run talos service install"],
      ["talos logs [--runner]", "follow talos's log (or the session runner's)"],
      ["talos open", "open this machine on the page"],
    ],
    examples: ["talos service install", "talos status --json"],
  },
  {
    title: "Folders sessions may run in",
    topics: ["folders"],
    commands: [
      ["talos folders [--json]", "list the folders this machine allows sessions in"],
      ["talos folders add <path> [--confirm-path <path>]", "allow sessions anywhere inside a folder, after a warning and questions (for scripts, --confirm-path with its exact real path answers them)"],
      ["talos folders remove <folder|path>", "stop allowing a folder: a name asks first, its full path doesn't; its sessions keep running"],
      ["talos folders rename <folder> <new-name>", "give a folder a new name (its path stays)"],
      ["talos folders files <folder|path> on|off [--confirm-path <path>]", "let loops set on the page use files in a folder, or stop it (off to start with); on warns and asks first (for scripts, --confirm-path with its exact real path answers)"],
    ],
    examples: ["talos folders add ~/code/website"],
  },
  {
    title: "Sessions",
    topics: ["sessions", "runner", "handoff"],
    commands: [
      ["talos sessions [--json]", "list this machine's Claude sessions"],
      ["talos sessions start [<folder>] [--name <name>] [--confirm-path <path>]", "start a session in an allowed folder or any subfolder, by name or path (here if none); anywhere else asks to allow it first, as folders add does"],
      ['talos sessions <session> send "<text>"', "send it a message (or pipe the text in)"],
      ["talos sessions [<session>] attach", "follow its conversation and type to it (Enter sends, Ctrl+J: new line, Tab: send a waiting message now, Ctrl+P: commands, like its loop; Ctrl-D leaves it running); with no session, choose one"],
      ["talos sessions <session> open", "open it on the page"],
      ["talos sessions <session> stop", "end a session"],
      ['talos sessions <session> rename "<name>"', "give it a new name (any text); its id never changes"],
      ["talos sessions <session> handoff", "have it write a note, clear its conversation and pick up from the note"],
      ["talos handoff [--auto on|off] [--warn <percent>] [--at <percent>] [--timing after-task|mid-task] [--json]", "show or change when sessions hand off: whether by themselves, how full a conversation is at the warning and at the handoff, and whether a task is stopped for it"],
      ['talos sessions <session> loop "<text>"|-f <file> --cron "<schedule>" --runs <n>|--until <date>', "send it a message (or a file, read each run) on a schedule, until a limit (999 runs or 7 days at most)"],
      ["talos sessions <session> loop [--json]", "show its loop: next run, runs sent and its history"],
      ['talos sessions <session> loop edit ["<text>"|-f <file>] [--cron ...] [--runs ...|--until ...]', "change the loop; it counts from the next run"],
      ["talos sessions <session> loop restart [--runs ...|--until ...]", "start the loop again, as after reaching its limit"],
      ["talos sessions <session> loop stop", "end the loop (the session keeps running)"],
      ["talos runner stop", "end the session runner and every session in it"],
    ],
    examples: [
      "talos sessions start website --name new-homepage",
      'talos sessions new-homepage send "use the logo blue"',
      'talos sessions new-homepage loop "check the build and fix what broke" --cron "0 * * * *" --runs 24',
    ],
  },
  {
    title: "Claude accounts sessions run on",
    topics: ["accounts"],
    commands: [
      ["talos accounts [--json]", "each account's last known usage limits and how old they are, the one new sessions start on and why, switching's rules, and which session is on which"],
      ["talos accounts add <name> [--from-stdin]", "save a long-lived login for an account: runs claude setup-token, then asks for the token it prints (a script pipes the token in with --from-stdin); checks it, then saves it"],
      ["talos accounts remove <name>", "forget an account (asks first); its sessions move to another"],
      ["talos accounts auto on|off [--order <a,b>] [--weekly <percent>|off] [--five-hour <percent>|off] [--notify-only on|off] [--move-back on|off]", "switch accounts by themselves: move every session to the next account in order once a limit reaches its percent (99 to start), or only say so, and back once the earlier one resets"],
      ["talos accounts use <name>", "hold every session on one account: nothing switches until resume"],
      ["talos accounts resume", "let switching choose again"],
    ],
    examples: ["talos accounts add work", "talos accounts auto on --order personal,work --weekly 95", "talos accounts use work"],
  },
  {
    title: "Workers: one Claude Code, one message, run to the end",
    topics: ["workers"],
    commands: [
      ['talos workers start <folder|path> ["<message>"] [--can read|edit] [--name <name>] [--timeout <30m>] [--model <model>] [--effort <level>] [--from-session <id>] [--confirm-edit <path>] [--json]', "run one Claude Code in an allowed folder (or a subfolder) with one message (or what's piped in): it never asks, can't run commands, and its reply comes out at the end. --can read (the default) reads files; edit also changes them, after a warning and typing the folder's full path, or --confirm-edit with its exact real path (a step to make sure the caller means that folder, not proof a person was there). --timeout is 2h at most; 4 run at once at most. --model is sonnet, opus, haiku, fable or a full model id, and --effort low, medium, high, xhigh or max (Claude Code's defaults otherwise). From a session, run it in the background"],
      ["talos workers [--json]", "list the workers running now"],
      ["talos workers --ended [--session <id>] [--json]", "list the workers that ended, newest first (only those a session started, with --session)"],
      ["talos workers <name> stop", "stop a worker"],
    ],
    examples: ['talos workers start website "list the pages that have no title"', 'talos workers start website "fix the typos in README.md" --can edit --timeout 10m', "talos workers --ended --json"],
  },
  {
    title: "Boards: tasks moving through a workflow, on the server",
    topics: ["boards", "tasks"],
    commands: [
      ["talos boards [--json]", "list your boards"],
      ["talos boards <board> [--json]", "show a board: its steps, and each task's step, how it's done and what it waits for"],
      ["talos boards add <name> --workflow <file>", "make a board from a workflow written in YAML"],
      ['talos tasks <task> add --board <board> "<title>" [--type <type>] [--parent <task>] [--ref <name>=<value>]...', "add a task at the workflow's first step; --ref folder=<folder> says which folder on a machine its steps run in"],
      ["talos tasks <task> signal <name> [--board <board>]", "not from here yet: a signal (like a go-ahead) is an approval, sent only by a signed-in person on the page"],
      ['talos tasks <task> release ["<why>"] [--board <board>]', "not from here yet: letting a held task go on is an approval, made only by a signed-in person on the page"],
      ["talos tasks <task> step [--board <board>] [--confirm-edit <path>]", "take the task's step from the server and do it here: the workflow's setup and facts run first, then a worker step runs a worker in the task's folder, a command step runs its command there, told its task as TALOS_TASK and TALOS_REF_<NAME> (every command in a sandbox), and the result goes back to the board; a step this machine can't start goes back at once"],
    ],
    examples: ["talos boards add site --workflow site.yaml", 'talos tasks T1 add --board site "Fix the login page" --ref folder=website', "talos tasks T1 step"],
  },
  {
    title: "Managers: Claude Code that works its share of a board",
    topics: ["managers"],
    commands: [
      ["talos managers [--json]", "list your managers: board, scope, way of working, limits, whether each runs, steps taken and refusals"],
      ["talos managers add <name> --board <board> [--tasks <a,b>] [--children] [--steps <a,b>] [--types <a,b>] [--workers on|off] [--except <steps>] [--limit-steps <n>] [--limit-hours <h>] [--limit-usage <percent>] [--prompt <file>]", "add a manager to a board: its scope (every part given must match; none is the whole board; --children takes in the named tasks' sub-tasks), whether worker steps go to workers (on, the default) or it does them itself (off; --except names steps that still go to a worker), its limits, and its first message (talos's own otherwise)"],
      ["talos managers <name> start [<folder>] [--confirm-edit <path>] [--model <model>]", "run the manager here as a talos session, in an allowed folder (here if none), marked as a manager on the page: it takes messages and Stop like any session, and ends at its hours, steps or usage limit. Its Claude Code has only its own talos managers commands and reading tools (and, without workers, editing inside the task it claimed); its workers and its edits may change files in the folder, so it asks for the folder's real path first (or --confirm-edit)"],
      ["talos managers <name> stop", "stop the manager and its session: its token stops working at once"],
      ["talos managers <name> next [--json]", "(the manager's own) its open tasks, how each one's step is done for it, and what each waits for"],
      ["talos managers <name> step <task>", "(the manager's own) have a worker, or the board, do the task's step, as talos tasks <task> step does"],
      ["talos managers <name> claim <task>", "(the manager's own, without workers) take a worker's step to do itself: prints the briefing and the folder to work in"],
      ["talos managers <name> report <task> <file>", "(the manager's own) send the FHIR report for a step it claimed, from a file in the task's folder"],
      ["talos managers <name> tune [--json]", "(the manager's own) the board's most corrected step, if one is worth a suggestion: its corrections by kind, recent reasons, its instructions now and changes rejected before; and the suggestion waiting, if any"],
      ["talos managers <name> suggest <file>", "(the manager's own) propose one new line for a step's instructions, from a JSON file in its folder (step, problem, evidence, change, why); one waits at a time, a person accepts or rejects it on the page, and a rejected one can't come back"],
      ["talos managers hook", "(run by the manager's Claude Code before each tool call) turn down anything a manager may not do"],
    ],
    examples: ["talos managers add bugs --board site --types bug --workers off --except review --limit-steps 40", "talos managers bugs start ~/code/site", "talos managers bugs stop"],
  },
];
const EVERYWHERE = [
  "  talos help [<thing>]   this list, or one part of it (like talos help sessions)",
  "  --help, -h             help for any command; --version, -V which talos this is",
  "  --json                 lists and status as JSON, for scripts",
].join("\n");

const HELP_TEXT_WIDTH = 72;
const wrapWords = (text: string, width: number): string[] =>
  text.split(" ").reduce<string[]>((lines, word) => {
    const last = lines.at(-1);
    return last !== undefined && last.length + 1 + word.length <= width ? [...lines.slice(0, -1), `${last} ${word}`] : [...lines, word];
  }, []);

const formatGroup = ({ title, commands, examples }: HelpGroup): string => {
  // Each on its own lines: side by side, they don't fit a normal terminal.
  const lines = commands.flatMap(([usage, text]) => [`  ${usage}`, ...wrapWords(text, HELP_TEXT_WIDTH).map((line) => `      ${line}`)]);
  return [`${title}:`, ...lines, "", "  for example:", ...examples.map((example) => `    ${example}`)].join("\n");
};

export const HELP_TEXT = ["talos: connects this machine to the Talos server", "", ...HELP_GROUPS.map(formatGroup).flatMap((group) => [group, ""]), EVERYWHERE, ""].join("\n");

// One group's help, or all of it for a topic that isn't one.
export const helpFor = (topic?: string): string => {
  const group = topic ? HELP_GROUPS.find(({ topics }) => topics.includes(topic)) : undefined;
  return group ? `${formatGroup(group)}\n\n${EVERYWHERE}\n` : HELP_TEXT;
};

// Every command's words up to its first name or path, for "did you mean".
export const KNOWN_COMMANDS: readonly string[] = HELP_GROUPS.flatMap(({ commands }) =>
  commands.map(([usage]) => usage.replace(/^talos /, "").split(" ").filter((word) => /^[a-z]+$/.test(word)).join(" ")),
).filter((command, index, all) => command && all.indexOf(command) === index);

const parseFoldersCommand = (args: string[], typed: string): Command => {
  const [action, target, newName, ...extraWords] = args;
  if (extraWords.length > 0) return { name: "unknown", typed };
  if (action === undefined) return { name: "folders-list" };
  if (action === "rename" && target && newName) return { name: "folders-rename", folderName: target, newName };
  if (action === "files" && target && (newName === "on" || newName === "off")) return { name: "folders-files", nameOrPath: target, isOn: newName === "on" };
  if (newName !== undefined) return { name: "unknown", typed };
  if (action === "add" && target) return { name: "folders-add", path: target };
  if (action === "remove" && target) return { name: "folders-remove", nameOrPath: target };
  return { name: "unknown", typed };
};

// `sessions start [<folder>]` starts one, here if no folder is named;
// otherwise the first word is a session (its id or its name) and the second
// says what to do with it. A message to send, or a new name, is the rest of
// the words; with no message, what's piped in.
const SESSION_ACTIONS = ["attach", "open", "stop", "rename", "handoff"] as const;
const parseSessionsCommand = (args: string[], typed: string): Command => {
  const [first, action, ...rest] = args;
  if (first === undefined) return { name: "sessions-list" };
  if (first === "start" && action === undefined) return { name: "sessions-start", folder: "." };
  if (first === "attach" && action === undefined) return { name: "sessions-attach", sessionId: null };
  if (first === "start" && action && rest.length === 0 && !SESSION_ACTIONS.some((known) => known === action) && action !== "send" && action !== "loop") {
    return { name: "sessions-start", folder: action };
  }
  if (action === "send") return { name: "sessions-send", sessionId: first, text: rest.length > 0 ? rest.join(" ") : null };
  if (action === "loop") return parseLoopCommand(first, rest, typed);
  if (action === "rename") return rest.length > 0 ? { name: "sessions-rename", sessionId: first, newName: rest.join(" ") } : { name: "unknown", typed };
  if (rest.length > 0) return { name: "unknown", typed };
  if (action === "attach") return { name: "sessions-attach", sessionId: first };
  if (action === "open") return { name: "sessions-open", sessionId: first };
  if (action === "stop") return { name: "sessions-stop", sessionId: first };
  if (action === "handoff") return { name: "sessions-handoff", sessionId: first };
  return { name: "unknown", typed };
};

// `loop` alone shows it; `edit`, `restart` and `stop` act on it; any other
// words are a new loop's message.
const parseLoopCommand = (sessionId: string, rest: string[], typed: string): Command => {
  const [loopAction, ...words] = rest;
  const text = words.length > 0 ? words.join(" ") : null;
  if (loopAction === undefined) return { name: "sessions-loop-show", sessionId };
  if (loopAction === "edit") return { name: "sessions-loop-edit", sessionId, message: text };
  if (loopAction === "restart" || loopAction === "stop") {
    return text === null ? { name: loopAction === "stop" ? "sessions-loop-stop" : "sessions-loop-restart", sessionId } : { name: "unknown", typed };
  }
  return { name: "sessions-loop-start", sessionId, message: rest.join(" ") };
};

// `accounts` alone lists them; the second word says what to do.
const parseAccountsCommand = (args: string[], typed: string): Command => {
  const [action, target, ...extraWords] = args;
  if (extraWords.length > 0) return { name: "unknown", typed };
  if (action === undefined) return { name: "accounts-list" };
  if (action === "resume" && target === undefined) return { name: "accounts-resume" };
  if (action === "auto" && (target === "on" || target === "off")) return { name: "accounts-auto", isOn: target === "on" };
  if (target === undefined) return { name: "unknown", typed };
  if (action === "add") return { name: "accounts-add", account: target };
  if (action === "remove") return { name: "accounts-remove", account: target };
  if (action === "use") return { name: "accounts-use", account: target };
  return { name: "unknown", typed };
};

// `workers` alone lists them; `start <folder> [<message>]` starts one, and
// `<name> stop` stops one.
const parseWorkersCommand = (args: string[], typed: string): Command => {
  const [first, second, ...rest] = args;
  if (first === undefined) return { name: "workers-list" };
  if (first === "start" && second !== undefined) return { name: "workers-start", folder: second, message: rest.length > 0 ? rest.join(" ") : null };
  if (second === "stop" && rest.length === 0) return { name: "workers-stop", workerName: first };
  return { name: "unknown", typed };
};

// `boards` lists them, `boards add <name>` makes one, `boards <name>` shows one.
const parseBoardsCommand = (args: string[], typed: string): Command => {
  const [first, second, ...rest] = args;
  if (rest.length > 0) return { name: "unknown", typed };
  if (first === undefined) return { name: "boards-list" };
  if (first === "add") return second === undefined ? { name: "unknown", typed } : { name: "boards-add", boardName: second };
  return second === undefined ? { name: "boards-show", boardName: first } : { name: "unknown", typed };
};

// `managers` lists them, `managers add <name>` adds one, `managers hook` is
// the hook; otherwise the first word is a manager and the second an action.
const parseManagersCommand = (args: string[], typed: string): Command => {
  const [first, second, ...rest] = args;
  if (first === undefined) return { name: "managers-list" };
  if (first === "hook") return second === undefined ? { name: "managers-hook" } : { name: "unknown", typed };
  if (first === "add") return second !== undefined && rest.length === 0 ? { name: "managers-add", managerName: second } : { name: "unknown", typed };
  if (second === "start" && rest.length <= 1) return { name: "managers-start", managerName: first, folder: rest[0] ?? null };
  if (second === "stop" && rest.length === 0) return { name: "managers-stop", managerName: first };
  if (second === "next" && rest.length === 0) return { name: "managers-next", managerName: first };
  if (second === "step" && rest.length === 1) return { name: "managers-step", managerName: first, taskId: rest[0]! };
  if (second === "claim" && rest.length === 1) return { name: "managers-claim", managerName: first, taskId: rest[0]! };
  if (second === "report" && rest.length === 2) return { name: "managers-report", managerName: first, taskId: rest[0]!, file: rest[1]! };
  if (second === "tune" && rest.length === 0) return { name: "managers-tune", managerName: first };
  if (second === "suggest" && rest.length === 1) return { name: "managers-suggest", managerName: first, file: rest[0]! };
  return { name: "unknown", typed };
};

// `tasks <task> <action> ...`: the words after `add` are the title, after
// `release` why.
const parseTasksCommand = (args: string[], typed: string): Command => {
  const [taskId, action, ...rest] = args;
  if (taskId === undefined || action === undefined) return { name: "unknown", typed };
  if (action === "add" && rest.length > 0) return { name: "tasks-add", taskId, title: rest.join(" ") };
  if (action === "signal" && rest.length === 1) return { name: "tasks-signal", taskId, signalName: rest[0]! };
  if (action === "release") return { name: "tasks-release", taskId, why: rest.length > 0 ? rest.join(" ") : null };
  if (action === "step" && rest.length === 0) return { name: "tasks-step", taskId };
  return { name: "unknown", typed };
};

const WHOLE_COMMANDS: Record<string, Command> = {
  connect: { name: "connect" },
  handoff: { name: "sessions-handoff-settings" },
  status: { name: "status" },
  update: { name: "update" },
  logs: { name: "logs" },
  open: { name: "open" },
  "runner stop": { name: "runner-stop" },
  "service install": { name: "service-install" },
  "service uninstall": { name: "service-uninstall" },
  "service start": { name: "service-start" },
  "service stop": { name: "service-stop" },
};

export const parseCommand = (args: string[]): Command => {
  const typed = args.join(" ");
  const [firstWord, ...otherWords] = args;
  if (firstWord === undefined) return { name: "help" };
  if (firstWord === "help" && otherWords.length <= 1) return { name: "help", ...(otherWords[0] && { topic: otherWords[0] }) };
  if (firstWord === "folders") return parseFoldersCommand(otherWords, typed);
  if (firstWord === "sessions") return parseSessionsCommand(otherWords, typed);
  if (firstWord === "accounts") return parseAccountsCommand(otherWords, typed);
  if (firstWord === "boards") return parseBoardsCommand(otherWords, typed);
  if (firstWord === "tasks") return parseTasksCommand(otherWords, typed);
  if (firstWord === "managers") return parseManagersCommand(otherWords, typed);
  // `agents` is the old name, kept working but not in the help.
  if (firstWord === "workers" || firstWord === "agents") return parseWorkersCommand(otherWords, typed);
  return WHOLE_COMMANDS[typed] ?? { name: "unknown", typed };
};
