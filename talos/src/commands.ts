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

export const isFolderCommand = (command: Command): command is FolderCommand => command.name.startsWith("folders-");
export const isSessionCommand = (command: Command): command is SessionCommand =>
  command.name.startsWith("sessions-") || command.name === "runner-stop";
export const isLoopCommand = (command: Command): command is LoopCommand => command.name.startsWith("sessions-loop-");
export const isAccountsCommand = (command: Command): command is AccountsCommand => command.name.startsWith("accounts-");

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
  return WHOLE_COMMANDS[typed] ?? { name: "unknown", typed };
};
