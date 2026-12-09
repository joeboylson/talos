// An account's usage: how full each of its limits is and when each resets.
export type Account = { name: string; token: string };

export type LimitWindow = { percent: number; resetsAtMs: number | null };

// Limits are keyed by name ("five-hour", "weekly" for Claude), so any service's limits fit.
export type Usage = { readAtMs: number; limits: Readonly<Record<string, LimitWindow>> };

// Reads one account's usage now. Passed in, so tests and examples use fakes.
export type UsageReader = (account: Account) => Promise<Usage>;

// A reader throws this when the service refuses the login (revoked or
// expired), so a program can stop choosing that account.
export class LoginRefused extends Error {}

export type LimitHit = { account: string; limit: string; percent: number; resetsAtMs: number | null };

// Once its reset time has passed, a limit is empty again, even before the
// next read says so.
export const windowAt = (window: LimitWindow, nowMs: number): LimitWindow =>
  window.resetsAtMs !== null && window.resetsAtMs <= nowMs ? { percent: 0, resetsAtMs: null } : window;

// The limits an account has reached under moveAt (percent by limit name).
// An account never read has reached none.
export const limitsHit = (account: string, usage: Usage | undefined, moveAt: Readonly<Record<string, number>>, nowMs: number): LimitHit[] =>
  Object.entries(moveAt).flatMap(([limit, atPercent]) => {
    const window = usage?.limits[limit];
    if (!window) return [];
    const { percent, resetsAtMs } = windowAt(window, nowMs);
    return percent >= atPercent ? [{ account, limit, percent, resetsAtMs }] : [];
  });
