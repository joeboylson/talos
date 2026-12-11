import { ASSIGNMENT_LIMITS as LIMITS } from "./limits";
import { findMachinePath } from "./paths";
import { DONE } from "./shapes";
import type { Board, Change, Refusal } from "./shapes";
import { taskOf } from "./tasks";

// Who sent the signal and when. The caller says: a timer rang, a customer wrote back.
export type SignalFrom = { by: string; atIso: string };

const refuse = (code: string, reason: string): { refused: Refusal } => ({ refused: { code, reason } });
const isText = (value: unknown): value is string => typeof value === "string" && value.trim() !== "" && value.length <= LIMITS.maxTextLength;
const isTime = (value: unknown): value is string => isText(value) && !Number.isNaN(Date.parse(value));

// Records that the signal `name` arrived for a task, so a step that waits for it can
// go, and a note on the task saying so. Refused, with the board as it was, when the
// task isn't there or is done, or the signal, who sent it or the time can't be used.
export const signal = (board: Board, taskId: string, name: string, { by, atIso }: SignalFrom): Change => {
  const task = taskOf(board, taskId);
  if (task === undefined) return refuse("unknown-task", `there is no task ${taskId}`);
  if (task.step === DONE) return refuse("done", `${taskId} is done already`);
  if (!isText(name)) return refuse("invalid", `a signal has a name of up to ${LIMITS.maxTextLength} characters`);
  if (!isText(by)) return refuse("invalid", `a signal says who sent it, in up to ${LIMITS.maxTextLength} characters`);
  if (!isTime(atIso)) return refuse("invalid", "a signal says when it arrived, as a time");
  const path = findMachinePath(name) ?? findMachinePath(by);
  if (path !== undefined) return refuse("machine-path", `${path} is a path on one machine; say where it is in the project instead`);
  const text = `signal "${name}" arrived`;
  return {
    board: {
      ...board,
      signals: { ...board.signals, [taskId]: [...(board.signals[taskId] ?? []), name] },
      notes: [...board.notes, { task: taskId, by, atIso, text }],
    },
  };
};
