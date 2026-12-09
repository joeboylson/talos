// A session's loop as talos keeps it: talos-loops' rules, with a message to
// send as its job. talos-loops' runs are converted to talos-shared's for the
// page and the talos command's --json.
import type { LoopLimit, LoopMessage, LoopRun as SharedLoopRun } from "talos-shared";
import { loopProblem as timingProblem, type LoopRun } from "../talos-loops";

export type Loop = { sessionId: string; message: LoopMessage; schedule: string; limit: LoopLimit; startedAtMs: number };

export const loopProblem = (loop: Loop): string | null => {
  if ("text" in loop.message && !loop.message.text.trim()) return "the loop's message is empty";
  if ("file" in loop.message && !loop.message.file.startsWith("/")) return `the loop's message file needs its full path, not ${loop.message.file}`;
  return timingProblem(loop);
};

// A run sends the message. One missed came due while the machine was off; one
// unreadable couldn't read its message file.
export const toSharedRun = (run: LoopRun): SharedLoopRun => {
  if (run.outcome === "ran") return { atMs: run.atMs, outcome: "sent" };
  if (run.outcome === "ended") return run;
  if (run.reason === "missed") return { atMs: run.atMs, outcome: "skipped", reason: "machine-off", missedRuns: run.missedRuns };
  return { atMs: run.atMs, outcome: "skipped", reason: run.reason === "busy" ? "busy" : "unreadable-file" };
};
