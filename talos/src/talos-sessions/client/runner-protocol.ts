import type { BunRequest } from "bun";
import { parseJsonOrNull } from "../json";
import { SESSION_LIMITS } from "../limits";
import { isPlainObject, readSessionEntries, readSessionList, type SessionEntry, type SessionSummary } from "../shapes";
import type { UsageLimits } from "../stream/stream-lines";

// What the session runner streams to talos: the session list whenever it
// changes, and each session's entries as Claude Code saves them.
export type RunnerEvent =
  | { type: "sessions"; sessions: SessionSummary[] }
  | { type: "session-entries"; sessionId: string; entries: SessionEntry[] }
  // Something the owner asked for that didn't happen, like a held answer dropped.
  | { type: "notice"; sessionId: string; message: string }
  // A message that waited for its turn and won't go in (after an interrupt),
  // given back to the page that sent it (its request id).
  | { type: "message-returned"; sessionId: string; text: string; requestId?: string }
  // What a session's Claude Code reported about its usage limits (see UsageLimits).
  | { type: "usage-limits"; sessionId: string; limits: UsageLimits }
  // A restart whose new Claude Code didn't start: the session carries on as it
  // was, on its old env.
  | { type: "restart-failed"; sessionId: string; reason: string };

// What the session runner sends when it turns a request down: a fixed code a
// program can check, and a reason to show. A malformed request isn't a refusal:
// it's a bug in the caller, answered with 400 and plain text.
export const REFUSAL_CODES = [
  "no-such-session",
  "already-running",
  "too-many-sessions",
  "folder-not-allowed",
  "folder-missing",
  "folder-unreadable",
  "folder-slow",
  "folder-busy",
  "folder-failed",
  "already-asking",
  "closed",
  "not-a-choice",
  "not-shown",
  "not-sendable",
  "too-many-waiting",
  "link-lost",
  "no-claude-code",
  "not-running",
  "not-now",
] as const;
export type RefusalCode = (typeof REFUSAL_CODES)[number];
export type FolderRefusalCode = Extract<RefusalCode, `folder-${string}`>;
export type Refusal = { code: RefusalCode; reason: string };

export const readRefusal = (value: unknown): Refusal | null => {
  const code = typeof value === "object" && value !== null ? Reflect.get(value, "code") : undefined;
  const reason = typeof value === "object" && value !== null ? Reflect.get(value, "reason") : undefined;
  const knownCode = REFUSAL_CODES.find((known) => known === code);
  return knownCode && typeof reason === "string" ? { code: knownCode, reason } : null;
};

// A locked session's Claude Code: only `tools` offered and only
// `allowedTools` allowed (the rest is turned down without asking), none of the
// machine's settings, hooks or MCP servers, and its file tools kept in its
// folder. `settings` go into its --settings (talos-sessions' own keys win);
// `env` is its own and stays across restarts, never in its command line;
// `stopAfterMs` ends it that long after it starts.
export type LockedSession = {
  tools: string[];
  allowedTools: string[];
  settings: Record<string, unknown>;
  env: Record<string, string>;
  model?: string;
  stopAfterMs?: number;
};

// env: extra environment for this one session's Claude Code (like a login),
// which a restart replaces. locked: see LockedSession.
export type StartSessionRequest = { sessionId: string; name: string; folderName: string; path: string; env?: Record<string, string>; locked?: LockedSession };

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

// Extra env as sent: names a shell takes, string values. undefined when none was sent.
export const readSessionEnv = (value: unknown): Record<string, string> | undefined | null => {
  if (value === undefined) return undefined;
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const entries = Object.entries(value);
  const isEnv = entries.every(([name, text]) => ENV_NAME.test(name) && typeof text === "string" && !text.includes("\0"));
  return isEnv ? Object.fromEntries(entries) : null;
};

// A tool name or rule as Claude Code's --tools and --allowedTools take them,
// like Bash(git log:*): no commas, which join the list.
const TOOL_RULE = /^[A-Za-z0-9_*:()./@\- ]+$/;
const isToolRule = (rule: unknown): rule is string => typeof rule === "string" && rule.length <= SESSION_LIMITS.maxToolRuleLength && TOOL_RULE.test(rule);
const isToolList = (value: unknown): value is string[] => Array.isArray(value) && value.length <= SESSION_LIMITS.maxLockedTools && value.every(isToolRule);

// undefined when none was sent; null when what was sent isn't one.
export const readLockedSession = (value: unknown): LockedSession | undefined | null => {
  if (value === undefined) return undefined;
  if (!isPlainObject(value)) return null;
  const { tools, allowedTools, settings, model, stopAfterMs } = value;
  const env = readSessionEnv(value.env);
  const isModel = model === undefined || isToolRule(model);
  const isStopAfter = stopAfterMs === undefined || (typeof stopAfterMs === "number" && stopAfterMs > 0 && stopAfterMs <= SESSION_LIMITS.maxTimerMs);
  if (!isToolList(tools) || !isToolList(allowedTools) || !isPlainObject(settings) || !env || !isModel || !isStopAfter) return null;
  return { tools, allowedTools, settings, env, ...(model !== undefined && { model }), ...(stopAfterMs !== undefined && { stopAfterMs: stopAfterMs as number }) };
};

export const RUNNER_ROUTES = {
  health: "/health",
  events: "/events",
  sessions: "/sessions",
  stop: "/stop",
  handoffSettings: "/handoff-settings",
} as const;

export const sessionRoute = (
  sessionId: string,
  action: "send" | "rename" | "send-now" | "hand-off" | "stop" | "interrupt" | "ask" | "answer" | "answer-permission" | "answer-questions" | "reply-level" | "restart",
) =>
  `${RUNNER_ROUTES.sessions}/${encodeURIComponent(sessionId)}/${action}`;

const isLimit = (value: unknown): value is UsageLimits[string] => {
  if (typeof value !== "object" || value === null) return false;
  const percent: unknown = Reflect.get(value, "percent");
  const resetsAtMs: unknown = Reflect.get(value, "resetsAtMs");
  return typeof percent === "number" && Number.isFinite(percent) && (resetsAtMs === null || (typeof resetsAtMs === "number" && Number.isFinite(resetsAtMs)));
};
const readLimits = (value: unknown): UsageLimits | null => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const entries = Object.entries(value);
  return entries.every(([, limit]) => isLimit(limit)) ? Object.fromEntries(entries.map(([name, { percent, resetsAtMs }]) => [name, { percent, resetsAtMs }])) : null;
};

// One event per line, so a stream can be read line by line.
export const encodeRunnerEvent = (runnerEvent: RunnerEvent): string => `${JSON.stringify(runnerEvent)}\n`;

export const parseRunnerEvent = (line: string): RunnerEvent | null => {
  const value = parseJsonOrNull(line);
  if (typeof value !== "object" || value === null) return null;
  const eventType: unknown = Reflect.get(value, "type");
  if (eventType === "sessions") {
    const sessions = readSessionList(Reflect.get(value, "sessions"));
    return sessions ? { type: "sessions", sessions } : null;
  }
  if (eventType === "session-entries") {
    const sessionId: unknown = Reflect.get(value, "sessionId");
    const entries = readSessionEntries(Reflect.get(value, "entries"));
    return typeof sessionId === "string" && entries ? { type: "session-entries", sessionId, entries } : null;
  }
  if (eventType === "notice") {
    const sessionId: unknown = Reflect.get(value, "sessionId");
    const message: unknown = Reflect.get(value, "message");
    return typeof sessionId === "string" && typeof message === "string" ? { type: "notice", sessionId, message } : null;
  }
  if (eventType === "restart-failed") {
    const sessionId: unknown = Reflect.get(value, "sessionId");
    const reason: unknown = Reflect.get(value, "reason");
    return typeof sessionId === "string" && typeof reason === "string" ? { type: "restart-failed", sessionId, reason } : null;
  }
  if (eventType === "message-returned") {
    const [sessionId, text, requestId] = ["sessionId", "text", "requestId"].map((field) => Reflect.get(value, field));
    if (typeof sessionId !== "string" || typeof text !== "string") return null;
    return { type: "message-returned", sessionId, text, ...(typeof requestId === "string" && { requestId }) };
  }
  if (eventType === "usage-limits") {
    const sessionId: unknown = Reflect.get(value, "sessionId");
    const limits = readLimits(Reflect.get(value, "limits"));
    return typeof sessionId === "string" && limits ? { type: "usage-limits", sessionId, limits } : null;
  }
  return null;
};

export const sessionIdOf = (request: BunRequest): string => request.params.sessionId ?? "";
