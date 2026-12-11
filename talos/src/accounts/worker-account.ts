// A worker's account (see "worker" in docs/GLOSSARY.md): picked once, with a
// room check, and the usage it reports handed to switching afterwards.
import { startSettings, windowAt } from "../talos-accounts";
import type { UsageLimits } from "../talos-sessions";
import { accountForNewSession, accountWithRoom, usageFromSession } from "./decide";
import { loadAccountState, loadAccounts, saveAccountState } from "./store";

export type WorkerAccount = { account: string; env: Record<string, string> };

// Null with no accounts saved (the machine's own login, unchecked);
// "no-room" when no account has room by the stored usage.
export const accountForWorker = async (): Promise<WorkerAccount | null | "no-room"> => {
  const saved = await loadAccounts();
  if (saved.accounts.length === 0) return null;
  const state = await loadAccountState();
  const nowMs = Date.now();
  const name = accountWithRoom(saved, state, accountForNewSession(saved, state, nowMs), nowMs);
  const account = saved.accounts.find((candidate) => candidate.name === name);
  return account ? { account: account.name, ...startSettings(account) } : "no-room";
};

// Saved as that account's newest usage in account-state.json, which the
// running talos reads at every check, so switching counts workers' use too.
// shortcut: a check running at the same moment can write over it; the next
// worker or session report brings it back. Add a lock if that matters.
export const noteWorkerUsage = async (account: string, limits: UsageLimits): Promise<void> => {
  const usage = usageFromSession(limits, Date.now());
  if (!usage) return;
  const state = await loadAccountState();
  const isNewer = (state.usage[account]?.readAtMs ?? -Infinity) < usage.readAtMs;
  if (isNewer) await saveAccountState({ ...state, usage: { ...state.usage, [account]: usage } });
};

// The highest percent of an account's usage limits now, by its last known
// usage; null when none is known.
export const highestUsagePercent = async (account: string, nowMs: number): Promise<number | null> => {
  const usage = (await loadAccountState()).usage[account];
  const percents = Object.values(usage?.limits ?? {}).map((window) => windowAt(window, nowMs).percent);
  return percents.length === 0 ? null : Math.max(...percents);
};
