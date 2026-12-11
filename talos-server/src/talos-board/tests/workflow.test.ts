import { describe, expect, test } from "bun:test";
import { durationMs, readWorkflow } from "../workflow";
import type { Workflow } from "../shapes";

const step = (more: object = {}) => ({ worker: "read", next: ["done"], ...more });
const flow = (steps: Record<string, unknown>, more: object = {}) => ({ steps, ...more });
const problemsOf = (value: unknown, duplicateKeys?: string[]): string[] => {
  const read = readWorkflow(value, duplicateKeys);
  return "problems" in read ? read.problems : [];
};

describe("readWorkflow", () => {
  test("reads a good workflow, with order as the steps in file order", () => {
    const read = readWorkflow(flow({ plan: step({ next: ["build"] }), build: step({ worker: undefined, run: "make", next: ["wait-ci"] }), "wait-ci": step({ worker: undefined, wait: "ci-green" }) , zeta: step(), alpha: step() }, { setup: "make setup", unfinished: "git status", facts: { tests: "make test" } })) as Workflow;
    expect(read.order).toEqual(["plan", "build", "wait-ci", "zeta", "alpha"]);
    expect(read.setup).toBe("make setup");
    expect(read.facts).toEqual({ tests: "make test" });
  });

  test("a workflow that isn't an object or has no steps is refused", () => {
    expect(problemsOf("nope")).toHaveLength(1);
    expect(problemsOf({})).toHaveLength(1);
    expect(problemsOf(flow({}))).toHaveLength(1);
  });

  describe("exactly one of worker / run / wait", () => {
    test("each one alone is fine", () => {
      expect(problemsOf(flow({ a: step(), b: { run: "make", next: ["done"] }, c: { wait: "ci", next: ["done"] } }))).toEqual([]);
    });
    test("none is refused", () => {
      expect(problemsOf(flow({ a: { next: ["done"] } }))).toEqual(["a: needs exactly one of worker, run, wait (has 0)"]);
    });
    test("two are refused", () => {
      expect(problemsOf(flow({ a: step({ run: "make" }) }))).toEqual(["a: needs exactly one of worker, run, wait (has 2)"]);
    });
    test("a worker that isn't read or edit is refused", () => {
      expect(problemsOf(flow({ a: step({ worker: "edit" }) }))).toEqual([]);
      expect(problemsOf(flow({ a: step({ worker: "write" }) }))).toEqual(["a: worker is one of read, edit"]);
    });
  });

  describe("next", () => {
    test("a step with a next is fine", () => {
      expect(problemsOf(flow({ a: step() }))).toEqual([]);
    });
    test("a missing next is refused", () => {
      expect(problemsOf(flow({ a: { worker: "read" } }))).toEqual(["a: next must list at least one step"]);
    });
    test("an empty next is refused", () => {
      expect(problemsOf(flow({ a: step({ next: [] }) }))).toEqual(["a: next must list at least one step"]);
    });
  });

  describe("routes name a step or done", () => {
    test("steps and done are fine", () => {
      expect(problemsOf(flow({ a: step({ next: ["b", "done"], on_fail: "a", spinoff_to: "b", needs: ["b"] }), b: step() }))).toEqual([]);
    });
    test("a next to nowhere is refused", () => {
      expect(problemsOf(flow({ a: step({ next: ["ghost"] }) }))).toEqual(["a: no step called ghost"]);
    });
    test("an on_fail to nowhere is refused", () => {
      expect(problemsOf(flow({ a: step({ on_fail: "ghost" }) }))).toEqual(["a: no step called ghost"]);
    });
    test("a spinoff_to to nowhere is refused", () => {
      expect(problemsOf(flow({ a: step({ spinoff_to: "ghost" }) }))).toEqual(["a: no step called ghost"]);
    });
    test("a needs to nowhere is refused", () => {
      expect(problemsOf(flow({ a: step({ needs: ["b", "ghost"] }), b: step() }))).toEqual(["a: no step called ghost"]);
    });
  });

  describe("unknown keys", () => {
    test("an unknown key on a step is refused", () => {
      expect(problemsOf(flow({ a: step({ colour: "red" }) }))).toEqual(["a: unknown key colour"]);
    });
    test("an unknown key on the workflow is refused", () => {
      expect(problemsOf(flow({ a: step() }, { colour: "red" }))).toEqual(["unknown key colour"]);
    });
  });

  describe("inputs", () => {
    test("known inputs are fine", () => {
      expect(problemsOf(flow({ a: step({ inputs: ["requirements", "tasks", "refs", "history", "notes"] }) }))).toEqual([]);
    });
    test("an unknown input is refused", () => {
      expect(problemsOf(flow({ a: step({ inputs: ["history", "diff"] }) }))[0]).toContain("a: unknown input diff");
    });
  });

  describe("max_passes", () => {
    test("1 and more are fine", () => {
      expect(problemsOf(flow({ a: step({ max_passes: 1 }), b: step({ max_passes: 3 }) }))).toEqual([]);
    });
    test("0, a negative and a non-number are refused", () => {
      expect(problemsOf(flow({ a: step({ max_passes: 0 }) }))).toEqual(["a: max_passes must be at least 1"]);
      expect(problemsOf(flow({ a: step({ max_passes: -2 }) }))).toEqual(["a: max_passes must be at least 1"]);
      expect(problemsOf(flow({ a: step({ max_passes: "two" }) }))).toEqual(["a: max_passes must be at least 1"]);
    });
  });

  test("a key the parser saw twice is refused", () => {
    expect(problemsOf(flow({ a: step() }), ["a: next"])).toEqual(["a: next appears twice"]);
  });

  test("every problem is listed, not just the first", () => {
    expect(problemsOf(flow({ a: step({ next: ["ghost"], max_passes: 0 }), b: { next: [] } }))).toHaveLength(4);
  });
});

describe("deadlines", () => {
  test("a wait step may have one, in minutes, hours or days", () => {
    expect(problemsOf(flow({ a: { wait: "go", deadline: "4h", next: ["done"] } }))).toEqual([]);
    expect([durationMs("30m"), durationMs("4h"), durationMs("2d")]).toEqual([1_800_000, 14_400_000, 172_800_000]);
    expect([durationMs("0h"), durationMs("4 h"), durationMs("4w"), durationMs(4)]).toEqual([undefined, undefined, undefined, undefined]);
  });

  test("only on a wait step, and only a duration it can read", () => {
    expect(problemsOf(flow({ a: step({ deadline: "4h" }) }))).toEqual(["a: only a wait step has a deadline"]);
    expect(problemsOf(flow({ a: { wait: "go", deadline: "soon", next: ["done"] } }))).toEqual(["a: deadline is minutes, hours or days, like 30m, 4h or 2d"]);
  });
});

describe("each value's type", () => {
  test("texts, lists of names and ticks are checked", () => {
    expect(problemsOf(flow({ a: step({ instructions: ["do it"], lock: 3, for: "task", proof: [1], needs: "b", inputs: "notes", ticks: "yes" }) }))).toEqual([
      "a: instructions must be text",
      "a: lock must be text",
      "a: for must be a list of names",
      "a: proof must be a list of names",
      "a: needs must be a list of names",
      "a: inputs must be a list of names",
      "a: ticks is true or false",
    ]);
    expect(problemsOf(flow({ a: { run: ["make"], next: ["done"] }, b: { wait: 5, next: ["done"] } }))).toEqual(["a: run must be text", "b: wait must be text"]);
  });

  test("a model is an alias or a full model id, and an effort is one of the levels", () => {
    expect(problemsOf(flow({ a: step({ model: "haiku", effort: "xhigh" }), b: step({ model: "claude-sonnet-5-5", effort: "low" }) }))).toEqual([]);
    expect(problemsOf(flow({ a: step({ model: "gpt", effort: "huge" }) }))).toEqual([
      "a: model is sonnet, opus, haiku, fable or a full model id (like claude-sonnet-5-5)",
      "a: effort is low, medium, high, xhigh, max",
    ]);
  });
});
