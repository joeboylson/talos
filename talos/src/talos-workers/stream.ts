// Reading Claude Code's stream-json output. Pure: lines in, what happened out.
import { WORKER_LIMITS, LIMIT_TEXT, LOGIN_REFUSED_TEXT, MAX_PERCENT, MS_PER_SECOND } from "./constants";
import type { WorkerCause, WorkerResult, WorkerUsage, TurnedDown } from "./shapes";

type Fields = Record<string, unknown>;

export type StreamRead = Omit<WorkerResult, "seconds" | "toolsOffered"> & { limitRejected: boolean };

const isFields = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value);

const parseFields = (line: string): Fields | null => {
  if (line.length > WORKER_LIMITS.maxLineChars) return null;
  try {
    const value: unknown = JSON.parse(line);
    return isFields(value) ? value : null;
  } catch {
    return null;
  }
};

// A tool result's content: plain text, or a list of parts with text.
const textOf = (content: unknown): string => {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((part) => (isFields(part) && typeof part.text === "string" ? part.text : typeof part === "string" ? part : "")).join("\n");
};

// The tool results marked as errors in a user line: where Claude Code says
// why it turned a call down.
const errorResultsIn = (event: Fields): { toolUseId: string; text: string }[] => {
  const message = event.type === "user" && isFields(event.message) ? event.message : null;
  const content = message && Array.isArray(message.content) ? message.content : [];
  return content.flatMap((part) => {
    const isErrorResult = isFields(part) && part.type === "tool_result" && part.is_error === true && typeof part.tool_use_id === "string";
    return isErrorResult ? [{ toolUseId: part.tool_use_id as string, text: textOf(part.content) }] : [];
  });
};

const isLimitRejected = (event: Fields): boolean => event.type === "rate_limit_event" && isFields(event.rate_limit_info) && event.rate_limit_info.status === "rejected";

// { five_hour: { utilization: 0.24, resetsAt: 1796855400 }, ... } in seconds.
const usageOf = (event: Fields): WorkerUsage | null => {
  const windows = isFields(event.rate_limit_info) ? event.rate_limit_info.unifiedWindows : null;
  if (!isFields(windows)) return null;
  const limits = Object.entries(windows).flatMap(([name, window]) => {
    const utilization = isFields(window) ? window.utilization : null;
    if (typeof utilization !== "number" || !Number.isFinite(utilization)) return [];
    const resetsAt = isFields(window) ? window.resetsAt : null;
    const resetsAtMs = typeof resetsAt === "number" && Number.isFinite(resetsAt) ? resetsAt * MS_PER_SECOND : null;
    // Rounded to a tenth, so 0.24 reads as 24, not 24.000000000000004.
    return [[name, { percent: Math.round(utilization * MAX_PERCENT * 10) / 10, resetsAtMs }] as const];
  });
  return limits.length === 0 ? null : Object.fromEntries(limits);
};

const replyOf = (result: Fields): string => {
  if (typeof result.result === "string") return result.result;
  return Array.isArray(result.errors) ? result.errors.filter((error) => typeof error === "string").join("\n") : "";
};

const turnedDownOf = (result: Fields, reasons: ReadonlyMap<string, string>): TurnedDown[] => {
  const denials = Array.isArray(result.permission_denials) ? result.permission_denials.filter(isFields) : [];
  return denials.map((denial) => ({
    tool: typeof denial.tool_name === "string" ? denial.tool_name : "",
    input: JSON.stringify(denial.tool_input ?? {}).slice(0, WORKER_LIMITS.inputChars),
    reason: (typeof denial.tool_use_id === "string" ? reasons.get(denial.tool_use_id) : undefined) ?? "",
  }));
};

const causeOfError = (result: Fields, limitRejected: boolean): WorkerCause => {
  const text = `${replyOf(result)} ${String(result.api_error_status ?? "")}`;
  if (LOGIN_REFUSED_TEXT.test(text)) return "login";
  if (limitRejected || LIMIT_TEXT.test(text)) return "limit";
  return "crash";
};

// Finished only on a result that isn't an error. With no result at all the
// caller knows better why (a timer, a stop); from the stream alone it's a
// crash, or the limit if Claude Code said it was rejected.
export const readWorkerStream = (lines: readonly string[]): StreamRead => {
  const events = lines.map(parseFields).filter((event) => event !== null);
  const result = events.findLast((event) => event.type === "result") ?? null;
  const rateLimits = events.filter((event) => event.type === "rate_limit_event");
  const limitRejected = rateLimits.some(isLimitRejected);
  const usage = rateLimits.map(usageOf).findLast((read) => read !== null) ?? null;
  if (!result) return { outcome: "stopped", cause: limitRejected ? "limit" : "crash", reply: "", turnedDown: [], usage, limitRejected };

  const reasons = new Map(events.flatMap(errorResultsIn).map(({ toolUseId, text }) => [toolUseId, text.slice(0, WORKER_LIMITS.reasonChars)]));
  const turnedDown = turnedDownOf(result, reasons);
  const reply = replyOf(result);
  if (result.is_error === false) return { outcome: "finished", reply, turnedDown, usage, limitRejected };
  return { outcome: "stopped", cause: causeOfError(result, limitRejected), reply, turnedDown, usage, limitRejected };
};

// What a running worker keeps of its stream, so a long run doesn't hold all of
// it: the last result, the last rate_limit_event, and the newest error tool
// results, cut down to what explains a turned-down call.
export type KeptStream = { result: string | null; rateLimit: string | null; errors: readonly string[]; limitRejected: boolean };

export const NOTHING_KEPT: KeptStream = { result: null, rateLimit: null, errors: [], limitRejected: false };

export const keepLine = (kept: KeptStream, line: string): KeptStream => {
  const event = parseFields(line);
  if (!event) return kept;
  if (event.type === "result") return { ...kept, result: line };
  if (event.type === "rate_limit_event") return { ...kept, rateLimit: line, limitRejected: kept.limitRejected || isLimitRejected(event) };
  const errorLines = errorResultsIn(event).map(({ toolUseId, text }) =>
    JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: toolUseId, is_error: true, content: text.slice(0, WORKER_LIMITS.reasonChars) }] } }),
  );
  if (errorLines.length === 0) return kept;
  return { ...kept, errors: [...kept.errors, ...errorLines].slice(-WORKER_LIMITS.maxKeptErrors) };
};

// A rejected rate_limit_event replaced by a later one still counts.
export const keptLines = (kept: KeptStream): string[] => {
  const rejected = kept.limitRejected ? [JSON.stringify({ type: "rate_limit_event", rate_limit_info: { status: "rejected" } })] : [];
  return [...kept.errors, ...rejected, ...(kept.rateLimit ? [kept.rateLimit] : []), ...(kept.result ? [kept.result] : [])];
};
