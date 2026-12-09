// What's specific to Claude: reading its usage, and starting Claude Code on
// an account.
import { CLAUDE_LIMITS, CLAUDE_TOKEN_ENV, CLAUDE_USAGE_BETA, CLAUDE_USAGE_TIMEOUT_MS, CLAUDE_USAGE_URL } from "./constants";
import { LoginRefused, type Account, type LimitWindow, type Usage, type UsageReader } from "./usage";

const readWindow = (value: unknown): LimitWindow | null => {
  if (typeof value !== "object" || value === null) return null;
  const utilization: unknown = Reflect.get(value, "utilization");
  const resetsAt: unknown = Reflect.get(value, "resets_at");
  if (typeof utilization !== "number" || !Number.isFinite(utilization)) return null;
  const resetsAtMs = typeof resetsAt === "string" ? Date.parse(resetsAt) : NaN;
  return { percent: utilization, resetsAtMs: Number.isNaN(resetsAtMs) ? null : resetsAtMs };
};

// The usage endpoint's answer: { five_hour: { utilization, resets_at }, seven_day: ... }.
// A limit it leaves out, or sends unreadable, isn't there. With neither
// readable ({}, an error, renamed keys) it's no read at all, so the last known
// usage stays rather than a full account looking free.
export const readClaudeUsageAnswer = (answer: unknown, readAtMs: number): Usage | null => {
  if (typeof answer !== "object" || answer === null) return null;
  const fiveHour = readWindow(Reflect.get(answer, "five_hour"));
  const weekly = readWindow(Reflect.get(answer, "seven_day"));
  if (!fiveHour && !weekly) return null;
  return {
    readAtMs,
    limits: { ...(fiveHour && { [CLAUDE_LIMITS.fiveHour]: fiveHour }), ...(weekly && { [CLAUDE_LIMITS.weekly]: weekly }) },
  };
};

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

// A reader that asks Anthropic, as Claude Code's /usage does. fetch is passed
// in, so tests and examples answer it themselves.
export const claudeUsageReader = ({ fetch, now = Date.now }: { fetch: FetchLike; now?: () => number }): UsageReader =>
  async (account: Account) => {
    const response = await fetch(CLAUDE_USAGE_URL, {
      headers: { Authorization: `Bearer ${account.token}`, "anthropic-beta": CLAUDE_USAGE_BETA },
      signal: AbortSignal.timeout(CLAUDE_USAGE_TIMEOUT_MS),
    });
    if (response.status === 401 || response.status === 403) throw new LoginRefused(`the usage check refused the login (${response.status})`);
    if (!response.ok) throw new Error(`the usage check answered ${response.status}`);
    const usage = readClaudeUsageAnswer(await response.json().catch(() => null), now());
    if (!usage) throw new Error("the usage check sent an answer it couldn't read");
    return usage;
  };

// What to start Claude Code with so it runs on this account. Only in its
// environment: on the command line, any program on the machine could read it.
export const startSettings = (account: Account): { env: Record<string, string> } => ({ env: { [CLAUDE_TOKEN_ENV]: account.token } });
