import { isIdentifierName } from "./identifiers";
import { LIMITS } from "./limits";
import { fieldOf, isRecord, isTextUpTo } from "./value-checks";

// A machine's Claude accounts (see "account" in docs/GLOSSARY.md), as its
// machine reports them and the page shows them. Never holds a login.
export type AccountLimitShown = { name: string; percent: number; resetsAtMs: number | null };
export type AccountShown = {
  name: string;
  // Empty until its usage is first read.
  limits: AccountLimitShown[];
  readAtMs: number | null;
  // Why the last usage read failed; the limits shown are the last known.
  problem?: string;
  // Its login was turned down: it needs a new one (talos accounts add).
  isRefused?: true;
};
// The rules every session on the machine follows; null while switching is off.
export type AccountRulesShown = { order: string[]; moveAt: Record<string, number>; isNotifyOnly: boolean; isMovingBack: boolean };
export type AccountsShown = {
  accounts: AccountShown[];
  // The account new sessions start on, and the one switching moves sessions to.
  current: string | null;
  // Why it's that one: talos-accounts' choice reason, or "held" when picked by hand.
  reason: string;
  rules: AccountRulesShown | null;
};

const isPercent = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1000;
const isTimeOrNull = (value: unknown): value is number | null => value === null || (typeof value === "number" && Number.isFinite(value));
const isShortText = (value: unknown): value is string => isTextUpTo(value, LIMITS.maxNameTextLength) && value.length > 0;

const readLimit = (value: unknown): AccountLimitShown | null => {
  if (!isRecord(value)) return null;
  const { name, percent, resetsAtMs } = value;
  return isShortText(name) && isPercent(percent) && isTimeOrNull(resetsAtMs) ? { name, percent, resetsAtMs } : null;
};

const readAccount = (value: unknown): AccountShown | null => {
  if (!isRecord(value)) return null;
  const { name, limits, readAtMs, problem, isRefused } = value;
  if (!isIdentifierName(name) || !Array.isArray(limits) || limits.length > LIMITS.maxAccountLimits || !isTimeOrNull(readAtMs)) return null;
  const readLimits = limits.map(readLimit);
  if (readLimits.some((limit) => limit === null)) return null;
  return {
    name,
    limits: readLimits as AccountLimitShown[],
    readAtMs,
    ...(isTextUpTo(problem, LIMITS.maxIdTextLength) && problem.length > 0 && { problem }),
    ...(isRefused === true && { isRefused }),
  };
};

const readRules = (value: unknown): AccountRulesShown | null | undefined => {
  if (value === null) return null;
  if (!isRecord(value)) return undefined;
  const { order, moveAt, isNotifyOnly, isMovingBack } = value;
  const isOrder = Array.isArray(order) && order.length <= LIMITS.maxAccounts && order.every(isIdentifierName);
  const isMoveAt = isRecord(moveAt) && Object.keys(moveAt).length <= LIMITS.maxAccountLimits && Object.entries(moveAt).every(([limit, percent]) => isShortText(limit) && isPercent(percent));
  return isOrder && isMoveAt && typeof isNotifyOnly === "boolean" && typeof isMovingBack === "boolean"
    ? { order: order as string[], moveAt: moveAt as Record<string, number>, isNotifyOnly, isMovingBack }
    : undefined;
};

// Both sides read it from messages, so neither trusts the shape.
export const readAccountsShown = (value: unknown): AccountsShown | null => {
  if (!isRecord(value)) return null;
  const accounts = fieldOf(value, "accounts");
  const current = fieldOf(value, "current");
  const reason = fieldOf(value, "reason");
  const rules = readRules(fieldOf(value, "rules"));
  if (!Array.isArray(accounts) || accounts.length > LIMITS.maxAccounts || rules === undefined) return null;
  const readAccounts = accounts.map(readAccount);
  if (readAccounts.some((account) => account === null)) return null;
  if (!(current === null || isIdentifierName(current)) || !isShortText(reason)) return null;
  return { accounts: readAccounts as AccountShown[], current, reason, rules };
};
