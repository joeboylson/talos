// What's specific to Claude: reading its usage, and starting Claude Code on
// an account.
import { CLAUDE_CODE_LIMIT_NAMES, CLAUDE_LIMITS, CLAUDE_TOKEN_ENV, CLAUDE_USAGE_BETA, CLAUDE_USAGE_TIMEOUT_MS, CLAUDE_USAGE_URL, MAX_PERCENT } from "./constants";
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
// in, so tests and examples answer it themselves. Only for a login with the
// profile and usage scopes (see CLAUDE_USAGE_URL); not one from setup-token.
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

const MS_PER_SECOND = 1000;

// One window of Claude Code's rate-limit info: utilization is a 0–1 fraction,
// resetsAt unix seconds.
const readClaudeCodeWindow = (value: unknown): LimitWindow | null => {
  if (typeof value !== "object" || value === null) return null;
  const utilization: unknown = Reflect.get(value, "utilization");
  const resetsAt: unknown = Reflect.get(value, "resetsAt");
  if (typeof utilization !== "number" || !Number.isFinite(utilization)) return null;
  const hasReset = typeof resetsAt === "number" && Number.isFinite(resetsAt);
  return { percent: utilization * MAX_PERCENT, resetsAtMs: hasReset ? resetsAt * MS_PER_SECOND : null };
};

// The usage Claude Code reports in its stream-json output, as a line like
// { type: "rate_limit_event", rate_limit_info: { unifiedWindows: { five_hour:
// { utilization: 0.15, resetsAt: 1796855400 }, seven_day: ... } } }.
// Windows it doesn't name in CLAUDE_CODE_LIMIT_NAMES are left out; with none
// readable it's no read at all.
export const readClaudeCodeRateLimit = (event: unknown, readAtMs: number): Usage | null => {
  if (typeof event !== "object" || event === null || Reflect.get(event, "type") !== "rate_limit_event") return null;
  const info: unknown = Reflect.get(event, "rate_limit_info");
  const windows: unknown = typeof info === "object" && info !== null ? Reflect.get(info, "unifiedWindows") : null;
  if (typeof windows !== "object" || windows === null) return null;
  const limits = Object.entries(windows).flatMap(([claudeCodeName, value]) => {
    const name = CLAUDE_CODE_LIMIT_NAMES[claudeCodeName];
    const window = name ? readClaudeCodeWindow(value) : null;
    return name && window ? [[name, window] as const] : [];
  });
  return limits.length === 0 ? null : { readAtMs, limits: Object.fromEntries(limits) };
};

// Claude Code's last line, when its login was refused: a result marked as an
// error whose text is the API's 401 ("Failed to authenticate. API Error: 401
// ... authentication_error ...").
const isLoginRefusedLine = (line: unknown): boolean => {
  if (typeof line !== "object" || line === null || Reflect.get(line, "type") !== "result" || Reflect.get(line, "is_error") !== true) return false;
  return /\b401\b|authenticat/i.test(JSON.stringify(Reflect.get(line, "result") ?? Reflect.get(line, "errors") ?? ""));
};

const parseLine = (line: string): unknown => {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
};

// Runs Claude Code on the account's login and returns its stdout lines. The
// program supplies it: which Claude Code, the prompt (a tiny one, since each
// read uses a little of the account's allowance), and a time limit.
export type RunClaudeCode = (env: Record<string, string>) => Promise<string[]>;

// A reader for logins that only run the model (from `claude setup-token`):
// it runs Claude Code once and takes the usage it reports along the way.
export const claudeCodeUsageReader = ({ run, now = Date.now }: { run: RunClaudeCode; now?: () => number }): UsageReader =>
  async (account: Account) => {
    const lines = (await run(startSettings(account).env)).map(parseLine);
    if (lines.some(isLoginRefusedLine)) throw new LoginRefused("Claude Code's login was refused (401)");
    const readAtMs = now();
    const usage = lines.map((line) => readClaudeCodeRateLimit(line, readAtMs)).findLast((read) => read !== null);
    if (!usage) throw new Error("Claude Code reported no usage");
    return usage;
  };

// What to start Claude Code with so it runs on this account. Only in its
// environment: on the command line, any program on the machine could read it.
export const startSettings = (account: Account): { env: Record<string, string> } => ({ env: { [CLAUDE_TOKEN_ENV]: account.token } });
