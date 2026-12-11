import { describe, expect, test } from "bun:test";
import { applyOutcome } from "../moves";
import { signal } from "../signals";
import { DONE } from "../shapes";
import type { Board, Change, Task, Workflow } from "../shapes";
import { addTask, createBoard } from "../tasks";
import { waitingFor } from "../waits";

const WORKFLOW: Workflow = {
  steps: {
    build: { worker: "edit", next: ["gate"] },
    gate: { wait: "approved", next: [DONE] },
  },
  order: ["build", "gate"],
};

const NOW = "2026-03-01T10:00:00Z";
const ok = (change: Change): Board => {
  if ("refused" in change) throw new Error(`refused: ${change.refused.code}: ${change.refused.reason}`);
  return change.board;
};
const code = (change: Change): string => ("refused" in change ? change.refused.code : "not refused");
const add = (board: Board, id: string, step = "gate") => {
  const added = ok(addTask(board, { id, title: id, type: "task" }));
  return { ...added, tasks: added.tasks.map((task: Task) => (task.id === id ? { ...task, step } : task)) };
};
const empty = () => createBoard(WORKFLOW);
const from = { by: "the timer", atIso: NOW };

describe("signal", () => {
  test("records that the signal arrived for the task", () => {
    const board = ok(signal(add(empty(), "T"), "T", "approved", from));
    expect(board.signals).toEqual({ T: ["approved"] });
  });

  test("and a note on the task, from whoever sent it, saying so", () => {
    const board = ok(signal(add(empty(), "T"), "T", "approved", from));
    expect(board.notes).toEqual([{ task: "T", by: "the timer", atIso: NOW, text: 'signal "approved" arrived' }]);
  });

  test("the task stops waiting for it, and can move on", () => {
    const waiting = add(empty(), "T");
    expect(waitingFor(waiting, "T")).toEqual(["signal approved has not arrived"]);
    const board = ok(signal(waiting, "T", "approved", from));
    expect(waitingFor(board, "T")).toEqual([]);
    expect(ok(applyOutcome(board, "T", { move: DONE, proof: {}, by: "board", atIso: NOW })).tasks[0]!.step).toBe(DONE);
  });

  test("other tasks' signals and notes are kept, and a second signal is added to the first", () => {
    const board = ok(signal(ok(signal(add(add(empty(), "A"), "B"), "A", "approved", from)), "A", "other", { by: "someone", atIso: NOW }));
    expect(board.signals).toEqual({ A: ["approved", "other"] });
    expect(board.notes.map((note) => note.by)).toEqual(["the timer", "someone"]);
    expect(ok(signal(board, "B", "approved", from)).signals).toEqual({ A: ["approved", "other"], B: ["approved"] });
  });

  test("a task that isn't there, or is done, is refused", () => {
    expect(code(signal(empty(), "nope", "approved", from))).toBe("unknown-task");
    expect(code(signal(add(empty(), "T", DONE), "T", "approved", from))).toBe("done");
  });

  test("the signal, who sent it and when are checked", () => {
    const board = add(empty(), "T");
    expect(code(signal(board, "T", " ", from))).toBe("invalid");
    expect(code(signal(board, "T", "x".repeat(301), from))).toBe("invalid");
    expect(code(signal(board, "T", "approved", { ...from, by: " " }))).toBe("invalid");
    expect(code(signal(board, "T", "approved", { ...from, atIso: "soon" }))).toBe("invalid");
  });

  test("a path from a machine is refused, since the note is posted", () => {
    expect(code(signal(add(empty(), "T"), "T", "/Users/joe/approved", from))).toBe("machine-path");
  });

  test("a refusal leaves the board as it was, and the board given isn't changed", () => {
    const board = add(empty(), "T");
    const before = JSON.stringify(board);
    signal(board, "T", " ", from);
    signal(board, "T", "approved", from);
    expect(JSON.stringify(board)).toBe(before);
  });
});
