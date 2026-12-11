import type { WorkerTools } from "./shapes";

// Look around, never change anything.
export const READ_TOOLS: WorkerTools = { tools: ["Read", "Grep", "Glob"], allowedTools: [] };
// Also change files. Writes are refused in dontAsk mode unless allowed by
// name, so the change tools are both offered and allowed.
export const EDIT_TOOLS: WorkerTools = {
  tools: ["Read", "Grep", "Glob", "Edit", "Write", "NotebookEdit"],
  allowedTools: ["Edit", "Write", "NotebookEdit"],
};

// Claude Code's own setting, so it keeps no memory folder for the worker's
// folder in ~/.claude/projects. On 2.1.330 this alone stops it; --restricted
// did too in our runs, but that's not what it's for.
export const DEFAULT_SETTINGS: Record<string, unknown> = { autoMemoryEnabled: false };

export const WORKER_LIMITS = {
  // A worker and everything it starts share this many open files.
  maxOpenFiles: 2048,
  // A stream line longer than this is skipped unread.
  maxLineChars: 4 * 1024 * 1024,
  // Error tool results kept to explain turned-down calls (the newest).
  maxKeptErrors: 200,
  reasonChars: 500,
  inputChars: 200,
  errorTailChars: 2000,
  // How long a process asked to stop, or one that has sent its result, has
  // before it's killed outright.
  exitWaitMs: 3000,
};

// Claude Code's text when it refused the login, or hit a usage limit.
export const LOGIN_REFUSED_TEXT = /\b401\b|authenticat/i;
export const LIMIT_TEXT = /usage limit|rate.?limit|hit your limit|limit reached|\b429\b/i;

export const MAX_PERCENT = 100;
export const MS_PER_SECOND = 1000;
