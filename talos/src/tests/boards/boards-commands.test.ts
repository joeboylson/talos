import { describe, expect, test } from "bun:test";
import { readRefs, runBoardsCommand, type BoardsDeps } from "../../boards/boards-commands";
import { outputForBoard } from "../../boards/step-commands";
import { readWorkerReport, workerMessage } from "../../boards/worker-report";
import { parseArgs } from "../../cli";
import { helpFor, isBoardsCommand, parseCommand } from "../../commands";
import type { WorkerReport } from "../../workers";

describe("boards and tasks commands", () => {
  test("boards: list, show and add", () => {
    expect(parseCommand(["boards"])).toEqual({ name: "boards-list" });
    expect(parseCommand(["boards", "site"])).toEqual({ name: "boards-show", boardName: "site" });
    expect(parseCommand(["boards", "add", "site"])).toEqual({ name: "boards-add", boardName: "site" });
    expect(parseCommand(["boards", "add"]).name).toBe("unknown");
    expect(parseCommand(["boards", "site", "extra"]).name).toBe("unknown");
  });

  test("tasks: add takes the rest as its title, release the rest as why", () => {
    expect(parseCommand(["tasks", "T1", "add", "Fix", "the", "login"])).toEqual({ name: "tasks-add", taskId: "T1", title: "Fix the login" });
    expect(parseCommand(["tasks", "T1", "signal", "go-ahead"])).toEqual({ name: "tasks-signal", taskId: "T1", signalName: "go-ahead" });
    expect(parseCommand(["tasks", "T1", "release"])).toEqual({ name: "tasks-release", taskId: "T1", why: null });
    expect(parseCommand(["tasks", "T1", "release", "flaky", "tests"])).toEqual({ name: "tasks-release", taskId: "T1", why: "flaky tests" });
    expect(parseCommand(["tasks", "T1", "step"])).toEqual({ name: "tasks-step", taskId: "T1" });
    expect(isBoardsCommand(parseCommand(["tasks", "T1", "step"]))).toBe(true);
  });

  test.each(["tasks", "tasks T1", "tasks T1 add", "tasks T1 signal", "tasks T1 signal a b", "tasks T1 step now", "tasks T1 go"])("%p is typed wrong", (typed) => {
    expect(parseCommand(typed.split(" ")).name).toBe("unknown");
  });

  test("--ref comes any number of times; the board's flags take values", () => {
    const { flags } = parseArgs(["tasks", "T1", "add", "x", "--board", "site", "--ref", "folder=website", "--ref", "ticket=42", "--type", "bug", "--parent", "T0"]);
    expect(flags).toMatchObject({ board: "site", type: "bug", parent: "T0", refs: ["folder=website", "ticket=42"] });
    expect(readRefs(flags.refs)).toEqual({ folder: "website", ticket: "42" });
    expect(() => readRefs(["folder"])).toThrow("--ref is <name>=<value>");
    expect(() => readRefs(["=x"])).toThrow("--ref is <name>=<value>");
    expect(() => parseArgs(["--ref"])).toThrow("--ref needs a value");
  });

  test("signal and release are approvals, so they say to approve on the page and reach no server", async () => {
    const deps = { readLink: async () => { throw new Error("reached the server"); } } as unknown as BoardsDeps;
    for (const typed of [["tasks", "T1", "signal", "go-ahead"], ["tasks", "T1", "release"]]) {
      const command = parseCommand(typed);
      if (!isBoardsCommand(command)) throw new Error("not a boards command");
      await expect(runBoardsCommand(command, parseArgs([]).flags, deps)).rejects.toThrow("only a signed-in person approves, on the page");
    }
    expect(helpFor("tasks")).toContain("not from here yet");
  });

  test("help has a group for boards and tasks", () => {
    expect(helpFor("tasks")).toContain("talos tasks <task> step");
    expect(helpFor("boards")).toContain("talos boards add <name> --workflow <file>");
  });
});

describe("what a step sends the board", () => {
  test("a command's output names no path on this machine, and only its end is kept", () => {
    expect(outputForBoard("ran in /Users/ann/site/src, home /Users/ann", "/Users/ann/site", "/Users/ann")).toBe("ran in ./src, home $HOME");
    expect(outputForBoard("x".repeat(1000) + "end", "/f", "/h")).toEndWith("end");
    expect(outputForBoard("x".repeat(1000), "/f", "/h").length).toBe(300);
  });

  const assignment = { resourceType: "Task", id: "a1", executionPeriod: { start: "2026-12-10T10:00:00.000Z" } };
  const ran = (reply: string, outcome: WorkerReport["outcome"] = "finished"): WorkerReport => ({ id: "w", name: "w", folder: "f", can: "read", toolsOffered: [], account: null, outcome, reply, turnedDown: [], seconds: 1 });

  test("the worker gets the assignment after its briefing", () => {
    expect(workerMessage("Do it.", assignment)).toStartWith("Do it.\n\n");
    expect(workerMessage("Do it.", assignment)).toContain('"id": "a1"');
  });

  test("the report is the reply's last json block", () => {
    const reply = 'Here.\n```json\n{"draft": 1}\n```\nFinal:\n```json\n{"status": "completed"}\n```';
    expect(readWorkerReport(ran(reply), assignment, "2026-12-10T10:05:00.000Z")).toEqual({ status: "completed" });
  });

  test("no readable report, or a worker that stopped, is a failed report", () => {
    const end = "2026-12-10T10:05:00.000Z";
    expect(readWorkerReport(ran("I did it."), assignment, end)).toMatchObject({ id: "a1", status: "failed", statusReason: { text: "the worker's reply had no report in a json block" }, executionPeriod: { start: assignment.executionPeriod.start, end } });
    expect(readWorkerReport(ran("```json\n{broken\n```"), assignment, end)).toMatchObject({ status: "failed" });
    expect(readWorkerReport({ ...ran(""), outcome: "stopped", cause: "timeout" }, assignment, end)).toMatchObject({ status: "failed", statusReason: { text: "the worker stopped (timeout)" } });
  });
});
