// Where accounts live on the machine: each file private and swapped in whole
// (talos-folder.ts). Logins are only in ACCOUNTS_FILE, and never in an error.
import { isIdentifierName, isRecord, parseJsonOrNull } from "talos-shared";
import { withLockFile } from "../folders-lock";
import { readIfThere, writePrivately } from "../talos-folder";
import { CLAUDE_LIMITS, readRules, type Account, type LimitHit, type Rules, type Usage } from "../talos-accounts";
import { ACCOUNTS_FILE, ACCOUNT_STATE_FILE, SESSION_ACCOUNTS_FILE, SESSION_ACCOUNTS_LOCK_FILE } from "./constants";

export type SavedAccount = Account & { savedAtMs: number };
export type SwitchRules = Extract<Rules, { kind: "switch" }>;
// auto: switching's rules, null while it's off. held: picked by hand, so
// nothing switches until resumed.
export type SavedAccounts = { accounts: SavedAccount[]; auto: SwitchRules | null; held: string | null };
// reason: talos-accounts' choice reason, or "held".
export type AccountState = {
  current: string | null;
  reason: string;
  usage: Record<string, Usage>;
  problems: Record<string, string>;
  refused: string[];
  hits: LimitHit[];
};

export const NO_ACCOUNTS: SavedAccounts = { accounts: [], auto: null, held: null };
export const NO_STATE: AccountState = { current: null, reason: "no-account", usage: {}, problems: {}, refused: [], hits: [] };
export const LIMIT_NAMES: readonly string[] = Object.values(CLAUDE_LIMITS);

const readSavedAccount = (value: unknown): SavedAccount | null => {
  if (!isRecord(value)) return null;
  const { name, token, savedAtMs } = value;
  return isIdentifierName(name) && typeof token === "string" && token !== "" && typeof savedAtMs === "number" ? { name, token, savedAtMs } : null;
};

// Null for anything that isn't the file's shape. Never says what's in it.
export const readSavedAccounts = (value: unknown): SavedAccounts | null => {
  if (!isRecord(value) || !Array.isArray(value.accounts)) return null;
  const accounts = value.accounts.map(readSavedAccount);
  if (accounts.some((account) => account === null)) return null;
  const auto = value.auto === null ? null : readRules(value.auto, LIMIT_NAMES);
  if (auto !== null && ("problems" in auto || auto.rules.kind !== "switch")) return null;
  const held = value.held === null || isIdentifierName(value.held) ? value.held : undefined;
  if (held === undefined) return null;
  return { accounts: accounts as SavedAccount[], auto: auto && (auto.rules as SwitchRules), held };
};

export const loadAccounts = async (): Promise<SavedAccounts> => {
  const text = await readIfThere(ACCOUNTS_FILE);
  if (text === null) return NO_ACCOUNTS;
  const saved = readSavedAccounts(parseJsonOrNull(text));
  if (!saved) throw new Error(`${ACCOUNTS_FILE} isn't an accounts file; fix or delete it, then add the accounts again`);
  return saved;
};

// shortcut: no lock, so two talos commands changing accounts at the same
// moment can lose one change; add one (like folders-lock.ts) if that happens.
export const changeAccounts = async (change: (saved: SavedAccounts) => SavedAccounts): Promise<SavedAccounts> => {
  const changed = change(await loadAccounts());
  await writePrivately(ACCOUNTS_FILE, JSON.stringify(changed, null, 2));
  return changed;
};

// The file only holds what the running talos last saw, so if it can't be read,
// start over empty.
export const loadAccountState = async (): Promise<AccountState> => {
  const read = parseJsonOrNull((await readIfThere(ACCOUNT_STATE_FILE)) ?? "null");
  const isState = isRecord(read) && (read.current === null || typeof read.current === "string") && typeof read.reason === "string" && isRecord(read.usage) && isRecord(read.problems) && Array.isArray(read.refused) && Array.isArray(read.hits);
  return isState ? (read as AccountState) : NO_STATE;
};

export const saveAccountState = (state: AccountState): Promise<void> => writePrivately(ACCOUNT_STATE_FILE, JSON.stringify(state, null, 2));

export const loadSessionAccounts = async (): Promise<Record<string, string>> => {
  const read = parseJsonOrNull((await readIfThere(SESSION_ACCOUNTS_FILE)) ?? "null");
  if (!isRecord(read)) return {};
  return Object.fromEntries(Object.entries(read).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
};

const saveSessionAccounts = (byId: Record<string, string>): Promise<void> => writePrivately(SESSION_ACCOUNTS_FILE, JSON.stringify(byId, null, 2));

// One change at a time across talos processes. A start holds it from
// recording its session until the runner has it, and the watcher from reading
// the runner's sessions until it drops the ended ones, so a session just
// recorded is never dropped as ended.
const withSessionAccountsLock = <T>(change: () => Promise<T>): Promise<T> =>
  withLockFile(SESSION_ACCOUNTS_LOCK_FILE, "another change to which account each session is on is still running", change);

const writeSessionAccount = async (sessionId: string, account: string | null): Promise<void> => {
  const { [sessionId]: _previous, ...others } = await loadSessionAccounts();
  return saveSessionAccounts(account === null ? others : { ...others, [sessionId]: account });
};

// null: back on the machine's own login.
export const setSessionAccount = (sessionId: string, account: string | null): Promise<void> =>
  withSessionAccountsLock(() => writeSessionAccount(sessionId, account));

// Records a new session's account (none: nothing to record), then starts it.
export const startOnRecordedAccount = <T>(sessionId: string, account: string | null, start: () => Promise<T>): Promise<T> =>
  withSessionAccountsLock(async () => {
    if (account !== null) await writeSessionAccount(sessionId, account);
    return start();
  });

// The live sessions, and each one's account. Drops the sessions that have
// ended; saved only when one has.
export const keepSessionAccounts = <Session extends { sessionId: string }>(listLive: () => Promise<Session[]>): Promise<{ live: Session[]; kept: Record<string, string> }> =>
  withSessionAccountsLock(async () => {
    const live = await listLive();
    const byId = await loadSessionAccounts();
    const kept = Object.fromEntries(Object.entries(byId).filter(([sessionId]) => live.some((session) => session.sessionId === sessionId)));
    if (Object.keys(kept).length !== Object.keys(byId).length) await saveSessionAccounts(kept);
    return { live, kept };
  });
