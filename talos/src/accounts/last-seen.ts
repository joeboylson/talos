// The accounts as the running talos last saw them, read without asking
// Anthropic. The app uses this because it only shows them.
import type { AccountsShown } from "talos-shared";
import { checkFromState, chooseMachineAccount, toAccountsShown } from "./decide";
import { loadAccountState, loadAccounts, loadSessionAccounts } from "./store";

// Null with no accounts saved. sessionAccounts: each session's account, by id.
export const accountsLastSeen = async (): Promise<{ shown: AccountsShown; sessionAccounts: Record<string, string> } | null> => {
  const saved = await loadAccounts();
  if (saved.accounts.length === 0) return null;
  const state = await loadAccountState();
  const nowMs = Date.now();
  const check = checkFromState(state);
  return { shown: toAccountsShown(saved, check, chooseMachineAccount(saved, check, state.current, nowMs), nowMs), sessionAccounts: await loadSessionAccounts() };
};
