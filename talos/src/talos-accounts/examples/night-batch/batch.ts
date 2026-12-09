// The night: each chapter is summarised on the account the rules choose, and
// each summary uses some of that account's limits. The meter below stands in
// for the service, which empties a limit when it resets.
import { CLAUDE_LIMITS, checkUsage, chooseAccount, readRules, startSettings, type Account, type ChoiceReason, type Usage } from "../../index";
import { MINUTE_MS, START_MS, readerFrom, usageFromData, type LimitData } from "../kit/kit";

export type BatchData = {
  accounts: Account[];
  rules: unknown;
  windowMinutes: Record<string, number>;
  start: Record<string, Record<string, LimitData>>;
  minutesPerJob: number;
  jobCost: Record<string, number>;
  chapters: string[];
};

export type JobRun = { chapter: string; atMs: number; account: string; reason: ChoiceReason; envNames: string[]; usage: Record<string, Usage> };

// One job's use of an account, after any reset that came due (the next reset
// is one window later).
const useAccount = (usage: Usage, cost: Record<string, number>, windowMinutes: Record<string, number>, nowMs: number): Usage => ({
  readAtMs: nowMs,
  limits: Object.fromEntries(
    Object.entries(usage.limits).map(([name, window]) => {
      const hasReset = window.resetsAtMs !== null && window.resetsAtMs <= nowMs;
      const after = hasReset ? { percent: 0, resetsAtMs: window.resetsAtMs! + (windowMinutes[name] ?? 0) * MINUTE_MS } : window;
      return [name, { ...after, percent: after.percent + (cost[name] ?? 0) }];
    }),
  ),
});

export const runBatch = async (data: BatchData): Promise<JobRun[]> => {
  const read = readRules(data.rules, Object.values(CLAUDE_LIMITS));
  if ("problems" in read) throw new Error(`the batch's rules: ${read.problems.join("; ")}`);
  const names = data.accounts.map(({ name }) => name);
  const startUsage = Object.fromEntries(Object.entries(data.start).map(([name, limits]) => [name, usageFromData(limits, START_MS)]));

  const step = async (done: Promise<{ meter: Record<string, Usage>; runs: JobRun[] }>, chapter: string, index: number) => {
    const { meter, runs } = await done;
    const nowMs = START_MS + index * data.minutesPerJob * MINUTE_MS;
    const check = await checkUsage({ accounts: data.accounts, readUsage: readerFrom((name) => meter[name]!) });
    const choice = chooseAccount({ accounts: names.filter((name) => !check.refused.includes(name)), rules: read.rules, usage: check.usage, current: runs.at(-1)?.account ?? null, nowMs });
    if (!choice.account) throw new Error("no account to run on");
    const account = data.accounts.find(({ name }) => name === choice.account)!;
    // The job would start with these; only their names are kept.
    const envNames = Object.keys(startSettings(account).env);
    const run: JobRun = { chapter, atMs: nowMs, account: account.name, reason: choice.reason, envNames, usage: check.usage };
    return { meter: { ...meter, [account.name]: useAccount(meter[account.name]!, data.jobCost, data.windowMinutes, nowMs) }, runs: [...runs, run] };
  };

  const { runs } = await data.chapters.reduce(step, Promise.resolve({ meter: startUsage, runs: [] as JobRun[] }));
  return runs;
};
