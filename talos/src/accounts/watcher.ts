// Switching, in the running talos (`talos connect`): every 2 minutes, and
// right after a talos command changes accounts, it takes the usage sessions
// reported for their accounts, reads the rest with a small check (at most
// every 15 minutes each, see accountsDue), chooses the current account, and
// has the session runner restart every session that isn't on it, between
// turns. Its notices go to the log and the page.
import { watchFile } from "node:fs";
import type { AccountsShown, Logger } from "talos-shared";
import { checkUsage, claudeCodeUsageReader, hideLogins, startSettings, type Account, type RunClaudeCode, type Usage, type UsageCheck } from "../talos-accounts";
import type { Result, SessionsConnection, UsageLimits } from "../talos-sessions";
import { ACCOUNTS_CHECK_MS, ACCOUNTS_FILE, ACCOUNTS_FILE_CHECK_MS, SESSION_ACCOUNTS_FILE } from "./constants";
import { accountsDue, combineUsage, decideAccounts, newestUsage, toAccountsShown, usageFromSession } from "./decide";
import { runSmallCheck } from "./small-check";
import { keepSessionAccounts, loadAccountState, loadAccounts, loadSessionAccounts, saveAccountState, setSessionAccount, type AccountState } from "./store";

// restart is the runner's: it answers at once and restarts once the turn ends.
type WatchedSessions = Pick<SessionsConnection, "isRunning" | "sessions"> & {
  restart: (sessionId: string, { env }: { env: Record<string, string> }) => Promise<Result>;
};
export type AccountsWatch = {
  sessions: WatchedSessions;
  log: Logger;
  tellPage: (notice: string) => void;
  // What to show, and which account each session is on, after every check.
  onChange: (shown: AccountsShown, sessionAccounts: Record<string, string>) => void;
  // Defaults to the real small check. Tests pass a fake, so none runs Claude Code.
  runClaudeCode?: RunClaudeCode;
};
// noteUsageLimits: what a session's Claude Code reported about its usage.
// noteRestartFailed: the runner couldn't start a session on the account it
// was moving to, so it's still on its old one.
export type AccountsWatcher = {
  noteUsageLimits: (sessionId: string, limits: UsageLimits) => void;
  noteRestartFailed: (sessionId: string, sessionName: string, reason: string) => Promise<void>;
};

const NOTHING_READ: UsageCheck = { usage: {}, problems: {}, refused: [] };

export const watchAccounts = ({ sessions, log, tellPage, onChange, runClaudeCode = runSmallCheck }: AccountsWatch): AccountsWatcher => {
  const readUsage = claudeCodeUsageReader({ run: runClaudeCode });
  // By account: the newest usage a session reported, and when a small check
  // was last tried. Only in memory: a restarted talos starts over.
  let reported: Record<string, Usage> = {};
  let triedAtMs: Record<string, number> = {};
  // Kept for hiding logins in a failed check's error, and for showing a
  // session's account as soon as a talos command records it.
  let knownAccounts: readonly Account[] = [];
  let lastShown: AccountsShown | null = null;
  // The last move asked for each session, so a failed one can be put back.
  // null: the machine's own login.
  let moves: Record<string, { from: string | null; to: string }> = {};
  const report = (shown: AccountsShown, sessionAccounts: Record<string, string>) => {
    lastShown = shown;
    onChange(shown, shown.accounts.length === 0 ? {} : sessionAccounts);
  };

  const check = async (): Promise<void> => {
    const saved = await loadAccounts();
    knownAccounts = saved.accounts;
    const nowMs = Date.now();
    if (saved.accounts.length === 0) return report(toAccountsShown(saved, NOTHING_READ, { current: null, reason: "no-account" }, nowMs), {});
    const before = await loadAccountState();
    const names = saved.accounts.map(({ name }) => name);
    const known = newestUsage(names, before.usage, reported);
    const checked = accountsDue(names, known, triedAtMs, nowMs);
    triedAtMs = { ...triedAtMs, ...Object.fromEntries(checked.map((name) => [name, nowMs])) };
    const fresh = await checkUsage({ accounts: saved.accounts.filter(({ name }) => checked.includes(name)), readUsage, lastKnown: known });
    Object.entries(fresh.problems).forEach(([name, problem]) => log.detail(`talos: couldn't read ${name}'s usage (${problem})`));
    const usageCheck = combineUsage({ names, before, reported, checked, fresh });
    const running = (await sessions.isRunning()) ? await sessions.sessions() : [];
    const liveSessionIds = running.map(({ sessionId }) => sessionId);
    const sessionAccounts = await keepSessionAccounts(liveSessionIds);
    const decision = decideAccounts({ saved, check: usageCheck, before, liveSessionIds, sessionAccounts, nowMs });
    const { current, reason, hits, restart, notices } = decision;

    // Saved before anything is said or restarted, so a check that fails
    // partway doesn't say it all again; the restarts are tried again next time.
    const after: AccountState = { current, reason, hits, ...usageCheck };
    if (!Bun.deepEquals(after, before)) await saveAccountState(after);
    notices.forEach((notice) => {
      log.event(`talos: accounts: ${notice}`);
      tellPage(`Accounts: ${notice}`);
    });
    const account = saved.accounts.find(({ name }) => name === current);
    for (const sessionId of account ? restart : []) {
      const nameOf = running.find((session) => session.sessionId === sessionId)?.name ?? sessionId;
      const result = await sessions.restart(sessionId, startSettings(account!));
      if (!result.ok) {
        log.warn(`talos: couldn't move ${nameOf} to ${account!.name} (${result.reason})`);
        continue;
      }
      moves = { ...moves, [sessionId]: { from: sessionAccounts[sessionId] ?? null, to: account!.name } };
      await setSessionAccount(sessionId, account!.name);
      log.event(`talos: ${nameOf} restarts on ${account!.name} after its turn`);
    }
    report(toAccountsShown(saved, usageCheck, decision, nowMs), await loadSessionAccounts());
  };

  // One check at a time; a failed one is logged, never thrown, since Bun
  // quits on an unhandled rejection and that would take the machine offline.
  let checking = Promise.resolve();
  const checkSoon = (): void => {
    checking = checking.then(check).catch((error: unknown) => {
      const problem = hideLogins(error instanceof Error ? error.message : String(error), knownAccounts);
      log.warn(`talos: couldn't check the accounts (${problem})`);
    });
  };
  const checkThenWait = (): void => {
    checkSoon();
    void checking.finally(() => setTimeout(checkThenWait, ACCOUNTS_CHECK_MS));
  };

  watchFile(ACCOUNTS_FILE, { interval: ACCOUNTS_FILE_CHECK_MS }, (now, earlier) => {
    if (now.mtimeMs !== earlier.mtimeMs) checkSoon();
  });
  // `talos sessions start` records the account of the session it starts.
  watchFile(SESSION_ACCOUNTS_FILE, { interval: ACCOUNTS_FILE_CHECK_MS }, (now, earlier) => {
    if (now.mtimeMs === earlier.mtimeMs || !lastShown) return;
    const shown = lastShown;
    void loadSessionAccounts().then(
      (sessionAccounts) => report(shown, sessionAccounts),
      (error: unknown) => log.warn(`talos: couldn't read which account each session is on (${error})`),
    );
  });
  checkThenWait();

  const noteUsageLimits = async (sessionId: string, limits: UsageLimits): Promise<void> => {
    const account = (await loadSessionAccounts())[sessionId];
    const usage = usageFromSession(limits, Date.now());
    if (account && usage) reported = { ...reported, [account]: usage };
  };
  const noteRestartFailed = async (sessionId: string, sessionName: string, reason: string): Promise<void> => {
    const { [sessionId]: move, ...otherMoves } = moves;
    if (!move) return log.warn(`talos: ${sessionName} couldn't restart (${reason})`);
    moves = otherMoves;
    const notice = `couldn't move ${sessionName} to ${move.to}; kept ${move.from ?? "the machine's own login"}`;
    log.warn(`talos: ${notice} (${reason})`);
    tellPage(`Accounts: ${notice}`);
    await setSessionAccount(sessionId, move.from).catch((error: unknown) => log.warn(`talos: couldn't save which account ${sessionName} is on (${error})`));
  };
  return {
    noteRestartFailed,
    noteUsageLimits: (sessionId, limits) =>
      void noteUsageLimits(sessionId, limits).catch((error: unknown) => log.warn(`talos: couldn't note a session's usage (${error})`)),
  };
};
