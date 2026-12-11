// What goes into a worker and what comes out of it.

// The tools offered, and those of them allowed without asking (no one is
// asked: anything else is turned down).
export type WorkerTools = { tools: readonly string[]; allowedTools: readonly string[] };

export type WorkerOutcome = "finished" | "stopped" | "not-started";
export type WorkerCause = "timeout" | "limit" | "login" | "crash" | "killed" | "no-claude";

// A tool call Claude Code refused, with what it would have done (cut short)
// and the reason Claude Code gave.
export type TurnedDown = { tool: string; input: string; reason: string };

// Each usage limit by Claude Code's own name (five_hour, seven_day), percent used 0-100.
export type WorkerUsage = Record<string, { percent: number; resetsAtMs: number | null }>;

export type WorkerResult = {
  outcome: WorkerOutcome;
  cause?: WorkerCause;
  // Claude's final reply (or Claude Code's error text when it stopped on one).
  reply: string;
  turnedDown: TurnedDown[];
  toolsOffered: string[];
  usage: WorkerUsage | null;
  seconds: number;
  // The end of Claude Code's error output, when it stopped without a result.
  errorText?: string;
};

export type RunWorkerInput = {
  // The Claude Code to run.
  command: string;
  // Where it works; its file tools can't reach outside it.
  folder: string;
  // Sent on its input, which is then closed.
  message: string;
  set: WorkerTools;
  // Its whole environment (nothing is added from this process's).
  env: Record<string, string>;
  timeoutMs: number;
  // Claude Code settings; replaces DEFAULT_SETTINGS' values it names.
  settings?: Record<string, unknown>;
  // Claude Code's model; its default when not given.
  model?: string;
  // Claude Code's effort level (like low or high); its default when not given.
  effort?: string;
  // Its process group, once it's started (to end it from elsewhere).
  onStarted?: (processGroup: number) => void;
  signal?: AbortSignal;
};
