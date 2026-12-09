// A night of CI: at each check every runner is given the account its rules
// choose, and a runner whose account changed is started again on it.
import { CLAUDE_LIMITS, CLAUDE_TOKEN_ENV, checkUsage, chooseAccount, newHits, readRules, startSettings, type Account, type Choice, type LimitHit, type Rules } from "../../index";
import { MINUTE_MS, START_MS, readerFrom, usageFromData, type LimitData } from "../kit/kit";

export type CiData = {
  accounts: Account[];
  runners: Record<string, unknown>;
  checks: { minutes: number; usage: Record<string, Record<string, LimitData>> }[];
};

export type RunnerEvent =
  | { type: "started"; atMs: number; runner: string; account: string; reason: Choice["reason"]; isOnIt: boolean }
  | { type: "stayed"; atMs: number; runner: string; account: string; reason: Choice["reason"] }
  | { type: "alert"; atMs: number; runner: string; hit: LimitHit };

// Starts a runner with these env variables and gives back what it says its
// login is (a fingerprint, never the login).
export type StartRunner = (env: Record<string, string>) => Promise<string>;

const FINGERPRINT_LENGTH = 8;
export const fingerprint = (login: string): string => new Bun.CryptoHasher("sha256").update(login).digest("hex").slice(0, FINGERPRINT_LENGTH);

// A real process, so the env is what a started program really gets.
export const startProcess: StartRunner = async (env) => {
  const script = `const h = new Bun.CryptoHasher("sha256").update(process.env.${CLAUDE_TOKEN_ENV} ?? ""); console.log(h.digest("hex").slice(0, ${FINGERPRINT_LENGTH}))`;
  const child = Bun.spawn([process.execPath, "-e", script], { env: { ...process.env, ...env }, stdout: "pipe" });
  return (await new Response(child.stdout).text()).trim();
};

const readRunners = (runners: Record<string, unknown>): [string, Rules][] =>
  Object.entries(runners).map(([name, value]) => {
    const read = readRules(value, Object.values(CLAUDE_LIMITS));
    if ("problems" in read) throw new Error(`${name}'s rules: ${read.problems.join("; ")}`);
    return [name, read.rules];
  });

type Held = Record<string, Choice>;

export const runDay = async (data: CiData, startRunner: StartRunner): Promise<RunnerEvent[]> => {
  const runners = readRunners(data.runners);
  const names = data.accounts.map(({ name }) => name);

  const atCheck = async (done: Promise<{ held: Held; events: RunnerEvent[] }>, check: CiData["checks"][number]) => {
    const { held, events } = await done;
    const nowMs = START_MS + check.minutes * MINUTE_MS;
    const table = Object.fromEntries(Object.entries(check.usage).map(([name, limits]) => [name, usageFromData(limits, nowMs)]));
    const { usage, refused } = await checkUsage({ accounts: data.accounts, readUsage: readerFrom((name) => table[name]!) });
    const usable = names.filter((name) => !refused.includes(name));

    const forRunner = async ([runner, rules]: [string, Rules]): Promise<{ runner: string; choice: Choice; events: RunnerEvent[] }> => {
      const before = held[runner];
      const choice = chooseAccount({ accounts: usable, rules, usage, current: before?.account ?? null, nowMs });
      const alerts = newHits(before?.hits ?? [], choice.hits).map((hit): RunnerEvent => ({ type: "alert", atMs: nowMs, runner, hit }));
      const account = data.accounts.find(({ name }) => name === choice.account);
      if (!account) throw new Error(`${runner} has no account`);
      if (before?.account === account.name) return { runner, choice, events: [...alerts, { type: "stayed", atMs: nowMs, runner, account: account.name, reason: choice.reason }] };
      const said = await startRunner(startSettings(account).env);
      const started: RunnerEvent = { type: "started", atMs: nowMs, runner, account: account.name, reason: choice.reason, isOnIt: said === fingerprint(account.token) };
      return { runner, choice, events: [...alerts, started] };
    };

    const results = await Promise.all(runners.map(forRunner));
    return {
      held: Object.fromEntries(results.map(({ runner, choice }) => [runner, choice])),
      events: [...events, ...results.flatMap((result) => result.events)],
    };
  };

  const { events } = await data.checks.reduce(atCheck, Promise.resolve({ held: {} as Held, events: [] as RunnerEvent[] }));
  return events;
};
