// Which account the machine's sessions run on, and what changes when that
// choice does. Pure: the watcher (watcher.ts) reads usage and runs sessions.
import { LIMITS, type AccountShown, type AccountsShown } from "talos-shared";
import { CLAUDE_CODE_LIMIT_NAMES, chooseAccount, limitsHit, newHits, windowAt, type LimitHit, type Usage, type UsageCheck } from "../talos-accounts";
import type { UsageLimits } from "../talos-sessions";
import { DEFAULT_MOVE_AT_PERCENT, USAGE_FRESH_MS } from "./constants";
import { LIMIT_NAMES, type AccountState, type SavedAccounts, type SwitchRules } from "./store";

export type MachineChoice = { current: string | null; reason: string; hits: LimitHit[] };

const MS_PER_MINUTE = 60_000;
const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;
const HOURS_SHOWN_UP_TO = 48;

// "40m", "5h", "3d".
const durationText = (ms: number): string => {
  const minutes = Math.max(1, Math.round(ms / MS_PER_MINUTE));
  const hours = Math.round(minutes / MINUTES_PER_HOUR);
  if (minutes < MINUTES_PER_HOUR) return `${minutes}m`;
  return hours <= HOURS_SHOWN_UP_TO ? `${hours}h` : `${Math.round(hours / HOURS_PER_DAY)}d`;
};

// "in 40m", "in 5h", "in 3d": how long until a limit resets.
export const resetsIn = (resetsAtMs: number | null, nowMs: number): string | null =>
  resetsAtMs === null ? null : `in ${durationText(resetsAtMs - nowMs)}`;

// "5m ago": how old a usage read is.
export const readAgo = (readAtMs: number | null, nowMs: number): string | null =>
  readAtMs === null ? null : `${durationText(nowMs - readAtMs)} ago`;

// What a session's Claude Code reported, under talos-accounts' limit names.
export const usageFromSession = (limits: UsageLimits, readAtMs: number): Usage | null => {
  const named = Object.entries(limits).flatMap(([claudeCodeName, window]) => {
    const name = CLAUDE_CODE_LIMIT_NAMES[claudeCodeName];
    return name ? [[name, window] as const] : [];
  });
  return named.length === 0 ? null : { readAtMs, limits: Object.fromEntries(named) };
};

const newerUsage = (first: Usage | undefined, second: Usage | undefined): Usage | undefined =>
  !first || (second && second.readAtMs > first.readAtMs) ? second : first;

// Each account's newest usage: the last saved, or what a session reported since.
export const newestUsage = (names: readonly string[], saved: Readonly<Record<string, Usage>>, reported: Readonly<Record<string, Usage>>): Record<string, Usage> =>
  Object.fromEntries(names.flatMap((name) => {
    const usage = newerUsage(saved[name], reported[name]);
    return usage ? [[name, usage]] : [];
  }));

// The accounts to read with a small check: usage unknown or older than
// USAGE_FRESH_MS (a session reporting keeps it fresh), and no small check
// tried in that time.
export const accountsDue = (names: readonly string[], known: Readonly<Record<string, Usage>>, triedAtMs: Readonly<Record<string, number>>, nowMs: number): string[] =>
  names.filter((name) => {
    const isStale = nowMs - (known[name]?.readAtMs ?? -Infinity) >= USAGE_FRESH_MS;
    const isTryDue = nowMs - (triedAtMs[name] ?? -Infinity) >= USAGE_FRESH_MS;
    return isStale && isTryDue;
  });

// The usage check after this round: the small checks' results for the
// accounts checked, the newest known usage for the rest. An account a session
// has reported for since `before` works, so its problem and refusal go.
export const combineUsage = ({ names, before, reported, checked, fresh }: {
  names: readonly string[];
  before: UsageCheck;
  reported: Readonly<Record<string, Usage>>;
  checked: readonly string[];
  fresh: UsageCheck;
}): UsageCheck => {
  const isHeardFrom = (name: string) => (reported[name]?.readAtMs ?? -Infinity) > (before.usage[name]?.readAtMs ?? -Infinity);
  const isKept = (name: string) => !checked.includes(name) && !isHeardFrom(name);
  return {
    usage: { ...newestUsage(names, before.usage, reported), ...fresh.usage },
    problems: Object.fromEntries(names.flatMap((name) => {
      const problem = fresh.problems[name] ?? (isKept(name) ? before.problems[name] : undefined);
      return problem ? [[name, problem]] : [];
    })),
    refused: names.filter((name) => fresh.refused.includes(name) || (isKept(name) && before.refused.includes(name))),
  };
};

// A held account wins. Next come switching's rules. With switching off, it
// stays on the current account (the first one to start with). A refused login
// is never picked by the rules or by staying, but a held account always wins.
export const chooseMachineAccount = (saved: SavedAccounts, check: UsageCheck, current: string | null, nowMs: number): MachineChoice => {
  const names = saved.accounts.map(({ name }) => name);
  const usable = names.filter((name) => !check.refused.includes(name));
  const ruled = saved.auto && chooseAccount({ accounts: usable, rules: saved.auto, usage: check.usage, current, nowMs });
  const hits = ruled?.hits ?? [];
  if (saved.held !== null && names.includes(saved.held)) return { current: saved.held, reason: "held", hits };
  if (ruled) return { current: ruled.account, reason: ruled.reason, hits };
  const stayOn = current !== null && usable.includes(current) ? current : (usable[0] ?? null);
  return stayOn === null ? { current: null, reason: "no-account", hits } : { current: stayOn, reason: "pinned", hits };
};

// The account a new session starts on: what the running talos last chose. If
// there's no choice yet (talos isn't running), it picks as if no usage was read.
export const accountForNewSession = (saved: SavedAccounts, state: AccountState, nowMs: number): string | null => {
  const isKnown = state.current !== null && saved.accounts.some(({ name }) => name === state.current);
  if (isKnown && (saved.held === null || saved.held === state.current)) return state.current;
  return chooseMachineAccount(saved, checkFromState(state), state.current, nowMs).current;
};

// A worker's account, picked once: the one new sessions start on if it has
// room by the stored usage, else the first in order that has. A held account
// is the only one tried. Null when none has room. Room is under switching's
// percents, or the default ones while switching is off.
export const accountWithRoom = (saved: SavedAccounts, state: AccountState, preferred: string | null, nowMs: number): string | null => {
  const names = saved.accounts.map(({ name }) => name);
  const moveAt = saved.auto?.moveAt ?? Object.fromEntries(LIMIT_NAMES.map((limit) => [limit, DEFAULT_MOVE_AT_PERCENT]));
  const hasRoom = (name: string) => !state.refused.includes(name) && limitsHit(name, state.usage[name], moveAt, nowMs).length === 0;
  const tried = saved.held !== null ? [saved.held] : [preferred, ...(saved.auto?.order ?? []), ...names];
  return tried.find((name): name is string => name !== null && names.includes(name) && hasRoom(name)) ?? null;
};

const hitText = ({ account, limit, percent, resetsAtMs }: LimitHit, nowMs: number): string => {
  const reset = resetsIn(resetsAtMs, nowMs);
  return `${account} reached its ${limit} limit (${Math.round(percent)}%${reset ? `, resets ${reset}` : ""})`;
};

const moveText = (choice: MachineChoice, before: string | null): string => {
  const to = choice.current;
  if (choice.reason === "held") return `sessions held on ${to} (talos accounts resume lets them switch)`;
  if (choice.reason === "moved-back") return `sessions move back to ${to}: its limits have room again`;
  if (choice.reason === "moved" && before) return `sessions move from ${before} to ${to}`;
  return `sessions now run on ${to}`;
};

export type AccountsDecision = MachineChoice & { restart: string[]; notices: string[] };
export type DecisionInput = {
  saved: SavedAccounts;
  check: UsageCheck;
  before: Pick<AccountState, "current" | "hits" | "refused">;
  liveSessionIds: readonly string[];
  sessionAccounts: Readonly<Record<string, string>>;
  nowMs: number;
};

// Every session not on the current account restarts on it. That includes
// sessions on no account (started before accounts were saved) and on a removed
// one. Notices say what changed, once each: a new current account, a limit
// newly reached, a login newly refused.
export const decideAccounts = ({ saved, check, before, liveSessionIds, sessionAccounts, nowMs }: DecisionInput): AccountsDecision => {
  const choice = chooseMachineAccount(saved, check, before.current, nowMs);
  const { current } = choice;
  const restart = current === null ? [] : liveSessionIds.filter((sessionId) => sessionAccounts[sessionId] !== current);
  const hasChanged = current !== before.current;
  const restartText = restart.length > 0 ? `; ${restart.length} session(s) restart on it between turns` : "";
  const notices = [
    ...(hasChanged && current !== null ? [`${moveText(choice, before.current)}${restartText}`] : []),
    ...(hasChanged && current === null && saved.accounts.length > 0 ? ["no account can be used; new sessions use this machine's own Claude login"] : []),
    ...newHits(before.hits, choice.hits).map((hit) => hitText(hit, nowMs)),
    ...check.refused.filter((name) => !before.refused.includes(name)).map((name) => `${name}'s login was refused; run talos accounts add ${name}`),
  ];
  return { ...choice, restart, notices };
};

export const shownRules = (rules: SwitchRules | null): AccountsShown["rules"] =>
  rules && { order: [...rules.order], moveAt: { ...rules.moveAt }, isNotifyOnly: rules.onLimit === "notify", isMovingBack: rules.moveBack };

// What the page and `talos accounts` show. Never a login.
export const toAccountsShown = (saved: SavedAccounts, check: UsageCheck, choice: Pick<MachineChoice, "current" | "reason">, nowMs: number): AccountsShown => ({
  accounts: saved.accounts.map(({ name }): AccountShown => {
    const usage = check.usage[name];
    const problem = check.problems[name]?.slice(0, LIMITS.maxIdTextLength);
    return {
      name,
      limits: Object.entries(usage?.limits ?? {}).map(([limit, window]) => ({ name: limit, ...windowAt(window, nowMs) })),
      readAtMs: usage?.readAtMs ?? null,
      ...(problem && { problem }),
      ...(check.refused.includes(name) && { isRefused: true as const }),
    };
  }),
  current: choice.current,
  reason: choice.reason,
  rules: shownRules(saved.auto),
});

export const checkFromState = ({ usage, problems, refused }: AccountState): UsageCheck => ({ usage, problems, refused });
