// How the talos command talks back (see docs/CLI_RULES.md): its flags, its
// errors and exit codes, and lists as tables for people or plain lines for
// scripts.

// The flags any command may take. --json, --help and --version are anyone's;
// --owner answers pairing's one question, --name names a new session,
// --confirm-path allows a folder for a script, --runner picks the session
// runner's log; --cron, --runs and --until set a loop's schedule and limit,
// and -f (--file) a file its message comes from; --auto, --warn, --at and
// --timing set when sessions hand off; --from-stdin reads an account's login
// from stdin, and --order, --weekly, --five-hour, --notify-only and
// --move-back set switching; --can, --timeout, --model, --effort,
// --from-session and --confirm-edit start a worker, and --ended and --session list ended ones;
// --workflow makes a board, and --board, --type, --parent and --ref (any
// number of them) say where a task goes and what it's about; --tasks,
// --children, --steps, --types, --workers, --except, the --limit-s and
// --prompt set a manager.
export type Flags = {
  json: boolean;
  help: boolean;
  version: boolean;
  runner: boolean;
  fromStdin: boolean;
  owner?: string;
  name?: string;
  confirmPath?: string;
  cron?: string;
  runs?: string;
  until?: string;
  file?: string;
  auto?: string;
  warn?: string;
  at?: string;
  timing?: string;
  order?: string;
  weekly?: string;
  fiveHour?: string;
  notifyOnly?: string;
  moveBack?: string;
  ended: boolean;
  can?: string;
  timeout?: string;
  model?: string;
  effort?: string;
  fromSession?: string;
  confirmEdit?: string;
  session?: string;
  workflow?: string;
  board?: string;
  type?: string;
  parent?: string;
  refs: string[];
  children: boolean;
  tasks?: string;
  steps?: string;
  types?: string;
  workers?: string;
  except?: string;
  limitSteps?: string;
  limitHours?: string;
  limitUsage?: string;
  prompt?: string;
};
export type ParsedArgs = { words: string[]; flags: Flags };

export const EXIT_CODES = { done: 0, failed: 1, usage: 2 } as const;

// Something the person can fix: one line, and the command that fixes it.
// A usage error (a command typed wrong) exits 2, any other 1.
export type CliError = Error & { fix?: string; exitCode: number };
export const cliError = (message: string, fix?: string, exitCode: number = EXIT_CODES.failed): CliError =>
  Object.assign(new Error(message), { exitCode, ...(fix && { fix }) });
const isCliError = (error: unknown): error is CliError => error instanceof Error && typeof Reflect.get(error, "exitCode") === "number";
export const usageError = (message: string, fix = "talos help"): CliError => cliError(message, fix, EXIT_CODES.usage);

const VALUE_FLAGS = { "--owner": "owner", "--name": "name", "--confirm-path": "confirmPath", "--cron": "cron", "--runs": "runs", "--until": "until", "--file": "file", "-f": "file", "--auto": "auto", "--warn": "warn", "--at": "at", "--timing": "timing", "--order": "order", "--weekly": "weekly", "--five-hour": "fiveHour", "--notify-only": "notifyOnly", "--move-back": "moveBack", "--can": "can", "--timeout": "timeout", "--model": "model", "--effort": "effort", "--from-session": "fromSession", "--confirm-edit": "confirmEdit", "--session": "session", "--workflow": "workflow", "--board": "board", "--type": "type", "--parent": "parent", "--tasks": "tasks", "--steps": "steps", "--types": "types", "--workers": "workers", "--except": "except", "--limit-steps": "limitSteps", "--limit-hours": "limitHours", "--limit-usage": "limitUsage", "--prompt": "prompt" } as const;
// Flags that may come more than once, each value kept in order.
const LIST_FLAGS = { "--ref": "refs" } as const;
const SWITCH_FLAGS = { "--json": "json", "--help": "help", "-h": "help", "--version": "version", "-V": "version", "--runner": "runner", "--from-stdin": "fromStdin", "--ended": "ended", "--children": "children" } as const;

// Words stay in order; flags may come anywhere. A word is a flag only when it's
// a dash and a letter (so "-1 is wrong" is a word), and `--` makes every word
// after it a word. An unknown flag, or one missing its value, is a usage error.
const looksLikeFlag = (arg: string): boolean => /^--?[A-Za-z]/.test(arg);
export const parseArgs = (argv: readonly string[]): ParsedArgs => {
  const empty: ParsedArgs = { words: [], flags: { json: false, help: false, version: false, runner: false, fromStdin: false, ended: false, refs: [], children: false } };
  const read = (rest: readonly string[], parsed: ParsedArgs): ParsedArgs => {
    const [arg, ...after] = rest;
    if (arg === undefined) return parsed;
    if (arg === "--") return { ...parsed, words: [...parsed.words, ...after] };
    if (arg in SWITCH_FLAGS) return read(after, { ...parsed, flags: { ...parsed.flags, [SWITCH_FLAGS[arg as keyof typeof SWITCH_FLAGS]]: true } });
    if (arg in LIST_FLAGS) {
      const [value, ...afterValue] = after;
      if (value === undefined || value.startsWith("-")) throw usageError(`${arg} needs a value`);
      const field = LIST_FLAGS[arg as keyof typeof LIST_FLAGS];
      return read(afterValue, { ...parsed, flags: { ...parsed.flags, [field]: [...parsed.flags[field], value] } });
    }
    if (arg in VALUE_FLAGS) {
      const [value, ...afterValue] = after;
      if (value === undefined || value.startsWith("-")) throw usageError(`${arg} needs a value`);
      return read(afterValue, { ...parsed, flags: { ...parsed.flags, [VALUE_FLAGS[arg as keyof typeof VALUE_FLAGS]]: value } });
    }
    if (looksLikeFlag(arg)) throw usageError(`there's no ${arg} option`);
    return read(after, { ...parsed, words: [...parsed.words, arg] });
  };
  return read(argv, empty);
};

// What goes to stderr for an error: its line, then the fix. A stack trace only
// with TALOS_DEBUG, for a bug rather than something the person can fix.
export const describeError = (error: unknown, isDebug: boolean): { text: string; exitCode: number } => {
  if (isCliError(error)) {
    const message = error.message.replace(/^talos: /, "");
    return { text: [`talos: ${message}`, ...(error.fix ? [`  run: ${error.fix}`] : [])].join("\n"), exitCode: error.exitCode };
  }
  const message = (error instanceof Error ? error.message : String(error)).replace(/^talos: /, "");
  const stack = isDebug && error instanceof Error && error.stack ? `\n${error.stack}` : "";
  return { text: `talos: ${message}${stack}`, exitCode: EXIT_CODES.failed };
};

// A list for people: a header row and aligned columns. Piped: tab-separated
// lines, no header, so `cut` and `awk` read it as they always have.
export const formatTable = (headers: readonly string[], rows: readonly (readonly string[])[], isTerminal: boolean): string => {
  if (!isTerminal) return rows.map((row) => row.join("\t")).join("\n");
  // By columns on screen, not characters: a wide letter (CJK, emoji) takes two.
  const widths = headers.map((header, column) => Math.max(Bun.stringWidth(header), ...rows.map((row) => Bun.stringWidth(row[column] ?? ""))));
  const line = (cells: readonly string[]) =>
    cells
      .map((cell, column) => (column === cells.length - 1 ? cell : cell + " ".repeat((widths[column] ?? 0) - Bun.stringWidth(cell))))
      .join("  ")
      .trimEnd();
  return [line(headers.map((header) => header.toUpperCase())), ...rows.map(line)].join("\n");
};

const editDistance = (a: string, b: string): number => {
  const firstRow = Array.from({ length: b.length + 1 }, (_, index) => index);
  const lastRow = [...a].reduce(
    (previous, letterOfA, rowIndex) =>
      [...b].reduce(
        (row, letterOfB, column) => [...row, Math.min(previous[column + 1]! + 1, row[column]! + 1, previous[column]! + (letterOfA === letterOfB ? 0 : 1))],
        [rowIndex + 1],
      ),
    firstRow,
  );
  return lastRow[b.length]!;
};

// The known command closest to what was typed, if one is close enough to be a typo.
export const closestCommand = (typed: string, known: readonly string[]): string | null => {
  const scored = known.map((command) => ({ command, distance: editDistance(typed, command) }));
  const best = scored.reduce<{ command: string; distance: number } | null>((closest, next) => (!closest || next.distance < closest.distance ? next : closest), null);
  // At most two letters off, and fewer for a short word, so a guess is a typo
  // and not just another word.
  const isTypo = best !== null && best.distance <= Math.min(2, Math.max(1, Math.floor(typed.length / 3)));
  return isTypo ? best.command : null;
};
