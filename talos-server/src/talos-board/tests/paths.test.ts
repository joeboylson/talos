import { describe, expect, test } from "bun:test";
import { findMachinePath } from "../paths";
import { addTask, createBoard } from "../tasks";
import type { Change, Workflow } from "../shapes";

const WORKFLOW: Workflow = { steps: { plan: { worker: "read", next: ["done"] } }, order: ["plan"] };
const add = (input: Partial<Parameters<typeof addTask>[1]>): Change => addTask(createBoard(WORKFLOW), { id: "t1", title: "T", type: "task", ...input });
const code = (change: Change) => ("refused" in change ? change.refused.code : "not refused");

describe("findMachinePath", () => {
  test.each([
    ["see /Users/ann/work/app.ts for it", "/Users/ann/work/app.ts"],
    ["at /home/ann/repo", "/home/ann/repo"],
    ["in /private/var/folders/x", "/private/var/folders/x"],
    ["open C:\\Users\\ann\\notes.txt now", "C:\\Users\\ann\\notes.txt"],
    ["edit ~/notes/todo.md", "~/notes/todo.md"],
    ["the file(/Users/ann/a.ts)", "/Users/ann/a.ts"],
    ["cwd:/home/ann", "/home/ann"],
    ["/Users/ann/first", "/Users/ann/first"],
    ["on /Volumes/ssd/proj/a.ts", "/Volumes/ssd/proj/a.ts"],
    ["read /tmp/x/y", "/tmp/x/y"],
    ["in /private/tmp/run", "/private/tmp/run"],
    ["under /var/folders/ab/T", "/var/folders/ab/T"],
    ["key /root/.ssh/id_rsa", "/root/.ssh/id_rsa"],
    ["ran /opt/homebrew/bin/bun", "/opt/homebrew/bin/bun"],
    ["mounted at /mnt/data/a", "/mnt/data/a"],
    ["open D:/work/notes.txt", "D:/work/notes.txt"],
  ])("finds the path in %p", (text, path) => {
    expect(findMachinePath(text)).toBe(path);
  });

  test.each([
    ["no path at all"],
    ["src/talos-board/paths.ts:12"],
    ["https://example.com/home/page"],
    ["https://example.com/Users/list"],
    ["either/or and and/home/ too"],
    ["a ratio of 3/4 and ~5 items"],
    ["version C: done"],
    ["the Users folder"],
    ["and/or, input/output and src/var/x.ts"],
    ["https://example.com/tmp/x and http://host/var/y"],
    ["the tmp and var folders"],
    [""],
  ])("finds nothing in %p", (text) => {
    expect(findMachinePath(text)).toBeUndefined();
  });

  test("gives the first one when there are several", () => {
    expect(findMachinePath("~/a then /home/b")).toBe("~/a");
  });
});

describe("addTask refuses machine paths", () => {
  test("in the title", () => {
    expect(code(add({ title: "Fix /Users/ann/app/x.ts" }))).toBe("machine-path");
  });

  test("in a reference, value or name", () => {
    expect(code(add({ refs: { file: "~/notes.md" } }))).toBe("machine-path");
    expect(code(add({ refs: { "/home/ann/x": "ok" } }))).toBe("machine-path");
  });

  test("in a requirement's text", () => {
    expect(code(add({ requirements: [{ id: "R1", text: "Matches C:\\work\\spec.md", owner: "worker" }] }))).toBe("machine-path");
  });

  test("the reason names the path", () => {
    const change = add({ title: "Fix /private/tmp/x" });
    expect("refused" in change && change.refused.reason).toContain("/private/tmp/x");
  });

  test("a task with only project paths is added", () => {
    expect(code(add({ title: "Fix src/app.ts:3", refs: { file: "src/app.ts", url: "https://example.com/home/x" }, requirements: [{ id: "R1", text: "Keep it small", owner: "worker" }] }))).toBe("not refused");
  });
});
