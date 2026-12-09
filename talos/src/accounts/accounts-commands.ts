// `talos accounts`: the Claude accounts this machine's sessions run on. Only
// these commands change them; the running talos (watcher.ts) acts on it.
import { LIMITS, isIdentifierName, toIdentifierName, type AccountShown, type AccountsShown } from "talos-shared";
import { askSecret, askYesNo, isPersonThere, say, tell } from "../ask";
import { cliError, formatTable, usageError, type Flags } from "../cli";
import type { AccountsCommand } from "../commands";
import { RUNNER_SCRIPT, TALOS_FOLDER } from "../constants";
import { CLAUDE_LIMITS, LoginRefused, checkUsage, claudeCodeUsageReader, hideLogins, readRules, type RulesRead, type RunClaudeCode, type Usage } from "../talos-accounts";
import { connectToSessions } from "../talos-sessions";
import { DEFAULT_MOVE_AT_PERCENT, LOGIN_SHAPE } from "./constants";
import { chooseMachineAccount, combineUsage, readAgo, resetsIn, shownRules, toAccountsShown } from "./decide";
import { runSmallCheck } from "./small-check";
import { LIMIT_NAMES, changeAccounts, loadAccountState, loadAccounts, loadSessionAccounts, saveAccountState, type SavedAccounts, type SwitchRules } from "./store";

// What the commands reach outside talos for, passed in so a test never runs
// Claude Code or waits on a real stdin.
export type AccountsEdges = { runClaudeCode: RunClaudeCode; readStdin: () => Promise<string> };
const REAL_EDGES: AccountsEdges = { runClaudeCode: runSmallCheck, readStdin: () => Bun.stdin.text() };

const REASON_TEXT: Record<string, string> = {
  held: "held by hand; talos accounts resume lets it switch",
  pinned: "switching is off",
  "first-with-room": "the first in order with room",
  "has-room": "it has room",
  moved: "the one before it reached a limit",
  "moved-back": "its limits have room again",
  "notify-only": "it's at a limit, and switching only says so",
  "all-at-limit": "every account is at a limit; this one frees up first",
  "no-account": "none can be used",
};
export const describeReason = (reason: string): string => REASON_TEXT[reason] ?? reason;

export const describeRules = (rules: AccountsShown["rules"]): string => {
  if (!rules) return "off";
  const moveAt = Object.entries(rules.moveAt).map(([limit, percent]) => `${limit} ${percent}%`).join(", ");
  return [`on: ${rules.order.join(", ")}`, `${rules.isNotifyOnly ? "says so" : "moves"} at ${moveAt}`, ...(rules.isMovingBack && !rules.isNotifyOnly ? ["moves back"] : [])].join("; ");
};

// "40% resets in 3h" for each limit, or "-" until its usage is read.
export const limitText = (account: AccountShown, limit: string, nowMs: number): string => {
  const window = account.limits.find(({ name }) => name === limit);
  if (!window) return "-";
  const reset = resetsIn(window.resetsAtMs, nowMs);
  return `${Math.round(window.percent)}%${reset ? ` resets ${reset}` : ""}`;
};

const usageText = (usage: Usage, nowMs: number): string =>
  Object.entries(usage.limits)
    .map(([limit, { percent, resetsAtMs }]) => `${limit} ${Math.round(percent)}%${resetsAtMs ? ` (resets ${resetsIn(resetsAtMs, nowMs)})` : ""}`)
    .join(", ");

const sessions = connectToSessions({ home: TALOS_FOLDER, runnerScript: RUNNER_SCRIPT });
const runningSessions = async () => ((await sessions.isRunning()) ? sessions.sessions() : []);

const NONE_SHOWN: AccountsShown = { accounts: [], current: null, reason: "no-account", rules: null };

// Shows the last usage known (the running talos keeps it fresh). Only an
// account with none at all gets a small check here, to keep this cheap.
const listAccounts = async (flags: Flags, edges: AccountsEdges): Promise<void> => {
  const saved = await loadAccounts();
  const running = await runningSessions();
  const byId = saved.accounts.length === 0 ? {} : await loadSessionAccounts();
  const nowMs = Date.now();
  const state = await loadAccountState();
  const names = saved.accounts.map(({ name }) => name);
  const unread = saved.accounts.filter(({ name }) => !state.usage[name] && !state.refused.includes(name));
  const before = { usage: state.usage, problems: state.problems, refused: state.refused };
  const fresh = unread.length === 0 ? null : await checkUsage({ accounts: unread, readUsage: claudeCodeUsageReader({ run: edges.runClaudeCode }) });
  const check = fresh ? combineUsage({ names, before, reported: {}, checked: unread.map(({ name }) => name), fresh }) : before;
  if (fresh) await saveAccountState({ ...state, ...check });
  const shown = saved.accounts.length === 0 ? NONE_SHOWN : toAccountsShown(saved, check, chooseMachineAccount(saved, check, state.current, nowMs), nowMs);
  const sessionsShown = running.map(({ sessionId, name }) => ({ sessionId, name, account: byId[sessionId] ?? null }));
  if (flags.json) return say(JSON.stringify({ ...shown, sessions: sessionsShown }, null, 2));
  if (shown.accounts.length === 0) return tell("talos: no accounts; sessions use this machine's own Claude login (talos accounts add <name>)");

  const sessionsOn = (account: string | null) => sessionsShown.filter((session) => session.account === account).map(({ name }) => name);
  const noteOf = ({ name, isRefused, problem }: AccountShown) =>
    isRefused ? `login refused: talos accounts add ${name}` : problem ?? (name === shown.current ? "new sessions" : "");
  const rows = shown.accounts.map((account) => [
    account.name,
    limitText(account, CLAUDE_LIMITS.fiveHour, nowMs),
    limitText(account, CLAUDE_LIMITS.weekly, nowMs),
    readAgo(account.readAtMs, nowMs) ?? "-",
    sessionsOn(account.name).join(", ") || "-",
    noteOf(account),
  ]);
  say(formatTable(["account", "five-hour", "weekly", "read", "sessions", "note"], rows, process.stdout.isTTY === true));
  tell(shown.current ? `talos: new sessions start on ${shown.current}: ${describeReason(shown.reason)}` : "talos: no account can be used; new sessions use this machine's own Claude login");
  tell(`talos: switching ${describeRules(shown.rules)}`);
  const onNone = sessionsOn(null);
  if (onNone.length > 0) tell(`talos: on this machine's own login until they move: ${onNone.join(", ")}`);
};

const failIfNoAccount = (saved: SavedAccounts, name: string): void => {
  if (!saved.accounts.some((account) => account.name === name)) throw cliError(`there's no account ${name}`, "talos accounts");
};

// A script passes the login on stdin. In a terminal, claude setup-token makes
// one (as janus run does the first time) and the person pastes it in hidden.
const readLogin = async (name: string, flags: Flags, edges: AccountsEdges): Promise<string> => {
  if (flags.fromStdin) return (await edges.readStdin()).trim();
  if (!isPersonThere()) throw cliError(`there's no terminal to ask for ${name}'s login in`, `talos accounts add ${name} --from-stdin < <file with its token>`, 2);
  tell(`talos: ${name} needs a long-lived login, made once: claude setup-token opens your browser; sign in there as that account, then paste the token it prints.`);
  if (await askYesNo("Run claude setup-token now?", true, { output: process.stderr })) {
    const made = Bun.spawnSync(["claude", "setup-token"], { stdio: ["inherit", "inherit", "inherit"] });
    if (!made.success) throw cliError("claude setup-token didn't finish, so nothing was saved", `talos accounts add ${name}`);
  }
  const token = await askSecret(`Paste the token for ${name}`, (typed) => (LOGIN_SHAPE.test(typed) ? null : "that isn't a token: one line with no spaces"));
  if (token === null) throw cliError("nothing was saved");
  return token;
};

// One small check, so a login Claude refuses is never saved. Any other failure
// (like a rate-limited read) still saves it: the login may well work, and the
// running talos reads its usage later. Null when the usage couldn't be read.
const checkLogin = async (name: string, token: string, edges: AccountsEdges): Promise<Usage | null> => {
  const account = { name, token };
  try {
    return await claudeCodeUsageReader({ run: edges.runClaudeCode })(account);
  } catch (error) {
    if (error instanceof LoginRefused) throw cliError(`Claude refused that login for ${name}, so nothing was saved`, "claude setup-token");
    const problem = hideLogins(error instanceof Error ? error.message : String(error), [account]);
    tell(`talos: couldn't read ${name}'s usage yet (${problem}); saving it anyway`);
    return null;
  }
};

// Added last in switching's order, so switching can use it.
export const withAccount = (saved: SavedAccounts, name: string, token: string, savedAtMs: number): SavedAccounts => {
  const account = { name, token, savedAtMs };
  const isNew = !saved.accounts.some((known) => known.name === name);
  const accounts = isNew ? [...saved.accounts, account] : saved.accounts.map((known) => (known.name === name ? account : known));
  const auto = saved.auto && !saved.auto.order.includes(name) ? { ...saved.auto, order: [...saved.auto.order, name] } : saved.auto;
  return { ...saved, accounts, auto };
};

export const withoutAccount = (saved: SavedAccounts, name: string): SavedAccounts => {
  const order = saved.auto?.order.filter((known) => known !== name) ?? [];
  return {
    accounts: saved.accounts.filter((known) => known.name !== name),
    auto: saved.auto && order.length > 0 ? { ...saved.auto, order } : null,
    held: saved.held === name ? null : saved.held,
  };
};

const addAccount = async (name: string, flags: Flags, edges: AccountsEdges): Promise<void> => {
  if (!isIdentifierName(name)) throw usageError("an account's name is lowercase letters, numbers and dashes", `talos accounts add ${toIdentifierName(name)}`);
  const saved = await loadAccounts();
  const isNew = !saved.accounts.some((account) => account.name === name);
  if (isNew && saved.accounts.length >= LIMITS.maxAccounts) throw cliError(`this machine already has ${LIMITS.maxAccounts} accounts`, "talos accounts remove <name>");
  const token = await readLogin(name, flags, edges);
  if (!LOGIN_SHAPE.test(token)) throw cliError("that isn't a login (what claude setup-token prints is one line with no spaces), so nothing was saved", `talos accounts add ${name}`);
  const usage = await checkLogin(name, token, edges);
  await changeAccounts((current) => withAccount(current, name, token, Date.now()));
  // A new login's usage replaces what was known for the name, or forgets it.
  const state = await loadAccountState();
  const { [name]: _old, ...otherUsage } = state.usage;
  const { [name]: _problem, ...otherProblems } = state.problems;
  await saveAccountState({ ...state, usage: usage ? { ...otherUsage, [name]: usage } : otherUsage, problems: otherProblems, refused: state.refused.filter((known) => known !== name) });
  say(`${isNew ? "saved" : "replaced the login of"} ${name}${usage ? `: ${usageText(usage, Date.now())}` : ""}`);
  if (saved.accounts.length === 0) tell("talos: running sessions move to it after their turns, and new ones start on it (talos accounts)");
};

const removeAccount = async (name: string): Promise<void> => {
  failIfNoAccount(await loadAccounts(), name);
  const isSure = !isPersonThere() || (await askYesNo(`Forget ${name}'s login? Its sessions move to another account after their turns.`, false, { output: process.stderr }));
  if (!isSure) return tell("talos: nothing was removed");
  await changeAccounts((saved) => withoutAccount(saved, name));
  say(`removed ${name}`);
};

const ON_OFF = { on: true, off: false } as const;
const readOnOff = (typed: string | undefined, flag: string): boolean | undefined => {
  if (typed === undefined) return undefined;
  if (typed === "on" || typed === "off") return ON_OFF[typed];
  throw usageError(`${flag} is on or off`, "talos help accounts");
};

// Switching's rules after the flags, starting from the ones saved (or janus's
// defaults: every account in the order saved, 99% of both limits, move and
// move back). A percent of "off" stops watching that limit.
export const rulesFromFlags = (saved: SwitchRules | null, accountNames: readonly string[], flags: Partial<Flags>): RulesRead => {
  const start: SwitchRules = saved ?? {
    kind: "switch",
    order: accountNames,
    moveAt: { [CLAUDE_LIMITS.weekly]: DEFAULT_MOVE_AT_PERCENT, [CLAUDE_LIMITS.fiveHour]: DEFAULT_MOVE_AT_PERCENT },
    onLimit: "move",
    moveBack: true,
  };
  const order = flags.order === undefined ? start.order : flags.order.split(",").map((name) => name.trim()).filter(Boolean);
  const unknown = order.filter((name) => !accountNames.includes(name));
  const percentOf = (typed: string) => Number(typed.replace(/%$/, ""));
  const changed = [
    [CLAUDE_LIMITS.weekly, flags.weekly],
    [CLAUDE_LIMITS.fiveHour, flags.fiveHour],
  ].filter((entry): entry is [string, string] => entry[1] !== undefined);
  const moveAt = changed.reduce<Record<string, number>>((all, [limit, typed]) => {
    const { [limit]: _dropped, ...others } = all;
    return typed === "off" ? others : { ...others, [limit]: percentOf(typed) };
  }, { ...start.moveAt });
  const notifyOnly = readOnOff(flags.notifyOnly, "--notify-only");
  const moveBack = readOnOff(flags.moveBack, "--move-back");
  const read = readRules(
    { kind: "switch", order, moveAt, onLimit: notifyOnly === undefined ? start.onLimit : notifyOnly ? "notify" : "move", moveBack: moveBack ?? start.moveBack },
    LIMIT_NAMES,
  );
  if (unknown.length === 0) return read;
  return { problems: [`order: no account called ${unknown.join(", ")} (talos accounts lists them)`, ...("problems" in read ? read.problems : [])] };
};

const setAuto = async (isOn: boolean, flags: Flags): Promise<void> => {
  const saved = await loadAccounts();
  if (!isOn) {
    await changeAccounts((current) => ({ ...current, auto: null }));
    return say("switching off: sessions stay on the account they're on (talos accounts use <name> moves them)");
  }
  if (saved.accounts.length === 0) throw cliError("there are no accounts to switch between", "talos accounts add <name>");
  const read = rulesFromFlags(saved.auto, saved.accounts.map(({ name }) => name), flags);
  if ("problems" in read) throw usageError(read.problems.join("; "), "talos help accounts");
  const auto = read.rules as SwitchRules;
  await changeAccounts((current) => ({ ...current, auto }));
  say(`switching ${describeRules(shownRules(auto))}`);
  if (saved.held) tell(`talos: sessions stay held on ${saved.held} until talos accounts resume`);
};

const holdAccount = async (name: string): Promise<void> => {
  failIfNoAccount(await loadAccounts(), name);
  await changeAccounts((saved) => ({ ...saved, held: name }));
  say(`every session runs on ${name} until talos accounts resume`);
  tell("talos: running sessions move to it after their turns, once talos is running (talos status)");
};

const resumeSwitching = async (): Promise<void> => {
  const { held } = await loadAccounts();
  if (held === null) return say("nothing was held");
  await changeAccounts((saved) => ({ ...saved, held: null }));
  say(`no longer held on ${held}`);
};

export const runAccountsCommand = async (command: AccountsCommand, flags: Flags, edges: AccountsEdges = REAL_EDGES): Promise<void> => {
  if (command.name === "accounts-list") return listAccounts(flags, edges);
  if (command.name === "accounts-add") return addAccount(command.account, flags, edges);
  if (command.name === "accounts-remove") return removeAccount(command.account);
  if (command.name === "accounts-auto") return setAuto(command.isOn, flags);
  if (command.name === "accounts-use") return holdAccount(command.account);
  return resumeSwitching();
};
