// Claude Code run headless speaks JSON lines: talos writes messages and
// control requests to its input, and reads the conversation, the end of each
// turn and its permission questions from its output. The shapes follow the
// Agent SDK's own (claude-agent-sdk-python, _internal/query.py).
import { parseJsonOrNull } from "../json";
import { SENT_BACK_START } from "../reply-length";
import { readTranscriptValue, type TranscriptItem } from "../transcript/transcript-lines";

// What one output line means to the runner. A conversation line is read with
// the transcript's own rules, so the page shows the same entries either way.
export type StreamEvent =
  | { type: "conversation"; items: TranscriptItem[] }
  // talos sent the reply just before this back (see reply-length.ts).
  | { type: "reply-sent-back" }
  | { type: "turn-over"; isError: boolean }
  | { type: "permission-ask"; requestId: string; toolUseId: string; tool: string; input: unknown }
  | { type: "permission-cancel"; requestId: string }
  | { type: "control-answer"; requestId: string; isOk: boolean }
  | { type: "context-use"; usedTokens: number; maxTokens: number }
  | { type: "usage-limits"; limits: UsageLimits }
  // conversationId: the id Claude Code now saves the conversation under.
  | { type: "reset"; conversationId: string | null };

// What Claude Code reported about its account's usage limits, by its own
// names for them (five_hour, seven_day): how full each is, 0–100, and when
// it resets.
export type UsageLimits = Record<string, { percent: number; resetsAtMs: number | null }>;

const isPlainObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const textField = (value: Record<string, unknown>, field: string): string | null => (typeof value[field] === "string" ? (value[field] as string) : null);

const readControlRequest = (line: Record<string, unknown>): StreamEvent | null => {
  const requestId = textField(line, "request_id");
  const request = line.request;
  if (!requestId || !isPlainObject(request) || request.subtype !== "can_use_tool") return null;
  const tool = textField(request, "tool_name");
  const toolUseId = textField(request, "tool_use_id");
  return tool && toolUseId ? { type: "permission-ask", requestId, toolUseId, tool, input: request.input } : null;
};

// How full the conversation is, as Claude Code's own /context counts it, of
// the model's whole window.
const CONTEXT_REQUEST_PREFIX = "talos-context-";
const readContextAnswer = (answer: unknown): StreamEvent | null => {
  if (!isPlainObject(answer)) return null;
  const { totalTokens: usedTokens, rawMaxTokens: maxTokens } = answer;
  const isUse = typeof usedTokens === "number" && typeof maxTokens === "number" && Number.isSafeInteger(usedTokens) && Number.isSafeInteger(maxTokens) && usedTokens >= 0 && maxTokens > 0;
  return isUse ? { type: "context-use", usedTokens, maxTokens } : null;
};

const readControlAnswer = (line: Record<string, unknown>): StreamEvent | null => {
  const response = line.response;
  const requestId = isPlainObject(response) ? textField(response, "request_id") : null;
  if (requestId?.startsWith(CONTEXT_REQUEST_PREFIX)) return isPlainObject(response) ? readContextAnswer(response.response) : null;
  return requestId && isPlainObject(response) ? { type: "control-answer", requestId, isOk: response.subtype === "success" } : null;
};

const MAX_PERCENT = 100;
const MS_PER_SECOND = 1000;

// { type: "rate_limit_event", rate_limit_info: { unifiedWindows: { five_hour:
// { utilization: 0.15, resetsAt: <unix seconds> }, ... } } }. A window that
// can't be read is left out; with none, the line says nothing.
const readUsageLimits = (line: Record<string, unknown>): StreamEvent | null => {
  const info = line.rate_limit_info;
  const windows = isPlainObject(info) ? info.unifiedWindows : null;
  if (!isPlainObject(windows)) return null;
  const limits = Object.entries(windows).flatMap(([name, window]) => {
    if (!isPlainObject(window) || typeof window.utilization !== "number" || !Number.isFinite(window.utilization)) return [];
    const resetsAtMs = typeof window.resetsAt === "number" && Number.isFinite(window.resetsAt) ? window.resetsAt * MS_PER_SECOND : null;
    return [[name, { percent: window.utilization * MAX_PERCENT, resetsAtMs }] as const];
  });
  return limits.length === 0 ? null : { type: "usage-limits", limits: Object.fromEntries(limits) };
};

// A line a sub-agent's work made (parent_tool_use_id set) isn't the session's
// own conversation, as a sub-agent's lines in the saved file aren't.
export const readStreamLine = (lineText: string): StreamEvent | null => {
  const line = parseJsonOrNull(lineText);
  if (!isPlainObject(line)) return null;
  const { type } = line;
  if (type === "assistant" || type === "user") {
    const isSubagent = line.parent_tool_use_id !== null && line.parent_tool_use_id !== undefined;
    if (!isSubagent && type === "user" && line.isSynthetic === true && JSON.stringify(line.message ?? null).includes(SENT_BACK_START)) return { type: "reply-sent-back" };
    return isSubagent ? null : { type: "conversation", items: readTranscriptValue(line) };
  }
  if (type === "result") return { type: "turn-over", isError: line.is_error === true };
  if (type === "control_request") return readControlRequest(line);
  if (type === "control_cancel_request") {
    const requestId = textField(line, "request_id");
    return requestId ? { type: "permission-cancel", requestId } : null;
  }
  if (type === "control_response") return readControlAnswer(line);
  if (type === "rate_limit_event") return readUsageLimits(line);
  if (type === "conversation_reset") return { type: "reset", conversationId: textField(line, "new_conversation_id") };
  return null;
};

type StreamImage = { mediaType: string; dataBase64: string };

// A message as the person's own, its images first as Claude Code puts them.
// No empty text block: the API turns one down.
export const userMessageLine = (text: string, images: readonly StreamImage[] = []): string => {
  const imageBlocks = images.map(({ mediaType, dataBase64 }) => ({ type: "image", source: { type: "base64", media_type: mediaType, data: dataBase64 } }));
  const content = imageBlocks.length === 0 ? text : [...imageBlocks, ...(text ? [{ type: "text", text }] : [])];
  return `${JSON.stringify({ type: "user", message: { role: "user", content }, parent_tool_use_id: null, session_id: "" })}\n`;
};

export const interruptLine = (requestId: string): string =>
  `${JSON.stringify({ type: "control_request", request_id: requestId, request: { subtype: "interrupt" } })}\n`;

// summary: worked out from the last answer's own count, with no extra requests.
export const contextUsageLine = (id: string): string =>
  `${JSON.stringify({ type: "control_request", request_id: `${CONTEXT_REQUEST_PREFIX}${id}`, request: { subtype: "get_context_usage", detail: "summary" } })}\n`;

// Allow runs the call as asked; deny gives Claude the reason as the call's
// error. It names the call too, as the Agent SDK's answer does.
export const permissionAnswerLine = (requestId: string, toolUseId: string, answer: { allow: true; input: unknown } | { allow: false; message: string }): string => {
  const decision = answer.allow ? { behavior: "allow", updatedInput: answer.input } : { behavior: "deny", message: answer.message };
  const response = { ...decision, toolUseID: toolUseId };
  return `${JSON.stringify({ type: "control_response", response: { subtype: "success", request_id: requestId, response } })}\n`;
};
