// A new session (from the page or `talos sessions start`) starts on the
// current account, its login only in the session's environment.
import { startSettings } from "../talos-accounts";
import { accountForNewSession } from "./decide";
import { loadAccountState, loadAccounts, loadSessionAccounts, setSessionAccount } from "./store";

// Null with no accounts saved: the session starts as it always has.
export const accountToStartOn = async (): Promise<{ account: string; env: Record<string, string> } | null> => {
  const saved = await loadAccounts();
  if (saved.accounts.length === 0) return null;
  const name = accountForNewSession(saved, await loadAccountState(), Date.now());
  const account = saved.accounts.find((candidate) => candidate.name === name);
  return account ? { account: account.name, ...startSettings(account) } : null;
};

// The account a session runs on now (switching moves it), or null.
export const accountOfSession = async (sessionId: string): Promise<string | null> => (await loadSessionAccounts())[sessionId] ?? null;

export const recordSessionAccount = (sessionId: string, started: { account: string } | null): Promise<void> =>
  started ? setSessionAccount(sessionId, started.account) : Promise.resolve();
