import { describe, expect, test } from "bun:test";
import { keepQuestions, shippingHolds } from "../../board-questions";
import { managerRefusal, newManager, readManagerSettings, unknownSteps, wayFor } from "../../managers";
import { addTask, createBoard, readWorkflow, type Board } from "../../talos-board";

const settings = { name: "fixer", board: "site", workers: false };

describe("reading a manager's settings", () => {
  test("the smallest is a name, a board and whether it uses workers", () => {
    expect(readManagerSettings(settings)).toEqual({ value: { ...settings, scope: {}, except: [], limits: {} } });
  });

  test.each([
    [{ ...settings, name: "Fixer" }, "lowercase"],
    [{ ...settings, name: "add" }, "lowercase"],
    [{ ...settings, workers: "no" }, "workers is true or false"],
    [{ ...settings, workers: true, except: ["review"] }, "except is for a manager without workers"],
    [{ ...settings, scope: { columns: ["x"] } }, "scope has tasks"],
    [{ ...settings, scope: { children: "yes" } }, "scope has tasks"],
    [{ ...settings, limits: { steps: 0 } }, "limits.steps"],
    [{ ...settings, limits: { hours: 99 } }, "limits.hours"],
    [{ ...settings, limits: { usage: 150 } }, "limits.usage"],
    [{ ...settings, limits: { money: 1 } }, "limits has steps"],
    [{ ...settings, prompt: "x".repeat(9000) }, "prompt is text"],
  ])("%p is refused", (body, reason) => {
    expect(readManagerSettings(body)).toEqual({ unreadable: expect.stringContaining(reason) });
  });
});

const board = (): Board => {
  const workflow = readWorkflow({ steps: { build: { worker: "edit", next: ["review"] }, review: { worker: "read", next: ["ship"] }, ship: { run: "bun test", next: ["done"] }, approve: { wait: "go", next: ["done"] } } });
  if ("problems" in workflow) throw new Error(workflow.problems.join());
  const added = addTask(createBoard(workflow), { id: "B1", title: "bug", type: "bug", atIso: "2026-12-10T10:00:00.000Z" });
  if ("refused" in added) throw new Error(added.refused.reason);
  return added.board;
};

describe("what the board lets a manager do", () => {
  const fixer = newManager({ name: "fixer", board: "site", scope: { types: ["bug"] }, workers: false, except: ["review"], limits: {} });

  test("a step it doesn't know in its scope or except is caught when it's added", () => {
    expect(unknownSteps(board(), { name: "x", board: "site", scope: { steps: ["reviw"] }, workers: false, except: ["tset"], limits: {} })).toEqual(["reviw", "tset"]);
  });

  test("its way at each kind of step", () => {
    expect(wayFor(fixer, { step: "build", how: { kind: "worker", can: "edit" } })).toBe("claim");
    expect(wayFor(fixer, { step: "review", how: { kind: "worker", can: "read" } })).toBe("step");
    expect(wayFor(fixer, { step: "ship", how: { kind: "run", command: "x" } })).toBe("step");
    expect(wayFor(fixer, { step: "approve", how: { kind: "wait", signal: "go" } })).toBe("none");
    expect(wayFor({ ...fixer, workers: true }, { step: "build", how: { kind: "worker", can: "edit" } })).toBe("step");
  });

  test("a task that's gone, or a manager past its steps, is refused before anything else", () => {
    expect(managerRefusal(board(), fixer, "B9", "step", 0)?.code).toBe("unknown-task");
    expect(managerRefusal(board(), { ...fixer, limits: { steps: 2 }, stepsDone: 2 }, "B1", "claim", 0)?.code).toBe("limit-reached");
    // A report still goes in past the limit, so work under way isn't lost.
    expect(managerRefusal(board(), { ...fixer, limits: { steps: 2 }, stepsDone: 2 }, "B1", "report", 0)).toBeUndefined();
    expect(managerRefusal(board(), fixer, "B1", "claim", 0)).toBeUndefined();
  });
});

describe("questions", () => {
  test("ids run on, and the blocks-shipping mark is read and taken off", () => {
    const at = { task: "B1", step: "build", from: "worker", atIso: "2026-12-10T10:00:00.000Z" };
    const kept = keepQuestions(keepQuestions([], ["Blocks shipping: drop the old API?"], at), ["blue?"], at);
    expect(kept.map(({ id, text, blocksShipping }) => ({ id, text, blocksShipping }))).toEqual([
      { id: "q1", text: "drop the old API?", blocksShipping: true },
      { id: "q2", text: "blue?", blocksShipping: false },
    ]);
    // Not at its final step: nothing is held yet.
    expect(shippingHolds(board(), kept, "B1")).toEqual([]);
  });
});
