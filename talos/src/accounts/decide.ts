// Which account the machine's sessions run on, and what changes when that
// choice does. Pure: the watcher (watcher.ts) reads usage and runs sessions.
import { LIMITS, type AccountShown, type AccountsShown } from "talos-shared";
import { chooseAccount, newHits, windowAt, type LimitHit, type UsageCheck } from "../talos-accounts";
import type { AccountState, SavedAccounts, SwitchRules } from "./store";

export type MachineChoice = { current: string | null; reason: string; hits: LimitHit[] };

const MS_PER_MINUTE = 60_000;
const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;
const HOURS_SHOWN_UP_TO = 48;

// "in 40m", "in 5h", "in 3d": how long until a limit resets.
export const resetsIn = (resetsAtMs: number | null, nowMs: number): string | null => {
  if (resetsAtMs === null) return null;
  const minutes = Math.max(1, Math.round((resetsAtMs - nowMs) / MS_PER_MINUTE));
  const hours = Math.round(minutes / MINUTES_PER_HOUR);
  if (minutes < MINUTES_PER_HOUR) return `in ${minutes}m`;
  return hours <= HOURS_SHOWN_UP_TO ? `in ${hours}h` : `in ${Math.round(hours / HOURS_PER_DAY)}d`;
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
