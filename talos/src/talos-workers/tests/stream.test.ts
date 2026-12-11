import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { workerArgs, EDIT_TOOLS, READ_TOOLS, readWorkerStream } from "../index";

// Real Claude Code 2.1.330 runs (haiku), with ids and folders as placeholders.
const fixture = (name: string): string[] => readFileSync(join(import.meta.dir, "fixtures", `${name}.jsonl`), "utf8").split("\n").filter(Boolean);
const result = (fields: Record<string, unknown>) => JSON.stringify({ type: "result", ...fields });
const rateLimit = (info: Record<string, unknown>) => JSON.stringify({ type: "rate_limit_event", rate_limit_info: info });

describe("readWorkerStream on real runs", () => {
  test("a read that finished gives the reply and the usage", () => {
    const read = readWorkerStream(fixture("finished-read"));
    expect(read).toMatchObject({ outcome: "finished", reply: "Milk", turnedDown: [], limitRejected: false });
    expect(read.cause).toBeUndefined();
    expect(Object.keys(read.usage ?? {})).toEqual(["five_hour", "seven_day"]);
    expect(read.usage?.five_hour?.resetsAtMs).toBeGreaterThan(Date.parse("2026-01-01"));
  });

  test("a call turned down comes with what it would have done and Claude Code's reason", () => {
    const read = readWorkerStream(fixture("turned-down"));
    expect(read.outcome).toBe("finished");
    expect(read.turnedDown).toEqual([
      {
        tool: "Read",
        input: '{"file_path":"<example>/outside.txt"}',
        reason: "<example>/outside.txt is outside <run>; --restricted confines the file tools to the working directory.",
      },
    ]);
  });

  test("a result marked as an error stops it, with Claude Code's text", () => {
    const read = readWorkerStream(fixture("is-error"));
    expect(read).toMatchObject({ outcome: "stopped", cause: "crash" });
    expect(read.reply).toContain("issue with the selected model");
  });
});

describe("readWorkerStream on made-up lines", () => {
  test("a refused login is a login stop", () => {
    const line = result({ is_error: true, result: "Failed to authenticate. API Error: 401 authentication_error" });
    expect(readWorkerStream([line])).toMatchObject({ outcome: "stopped", cause: "login" });
  });

  test("a usage limit in the text is a limit stop", () => {
    const line = result({ is_error: true, result: "You've hit your limit · resets 3pm" });
    expect(readWorkerStream([line])).toMatchObject({ outcome: "stopped", cause: "limit" });
  });

  test("a rejected rate_limit_event is a limit stop, even with no result", () => {
    const read = readWorkerStream([rateLimit({ status: "rejected", unifiedWindows: { five_hour: { utilization: 1, resetsAt: 1800000000 } } })]);
    expect(read).toMatchObject({ outcome: "stopped", cause: "limit", limitRejected: true, usage: { five_hour: { percent: 100, resetsAtMs: 1800000000000 } } });
  });

  test("an overage that's rejected isn't the limit", () => {
    const read = readWorkerStream([rateLimit({ status: "allowed", overageStatus: "rejected" }), result({ is_error: false, result: "ok" })]);
    expect(read).toMatchObject({ outcome: "finished", limitRejected: false });
  });

  test("only a result that says it isn't an error is finished", () => {
    expect(readWorkerStream([result({ result: "no is_error" })])).toMatchObject({ outcome: "stopped", cause: "crash" });
    expect(readWorkerStream([])).toMatchObject({ outcome: "stopped", cause: "crash", reply: "" });
    expect(readWorkerStream(["not json", "[1,2]"])).toMatchObject({ outcome: "stopped", cause: "crash" });
  });

  test("the last result counts, and its errors are its reply when it has no text", () => {
    const read = readWorkerStream([result({ is_error: false, result: "first" }), result({ is_error: true, errors: ["went wrong"] })]);
    expect(read).toMatchObject({ outcome: "stopped", cause: "crash", reply: "went wrong" });
  });

  test("a turned-down call's input is cut to 200 characters, and one with no reason found has none", () => {
    const denial = { tool_name: "Write", tool_use_id: "toolu_1", tool_input: { file_path: "x".repeat(500) } };
    const [turnedDown] = readWorkerStream([result({ is_error: false, result: "", permission_denials: [denial] })]).turnedDown;
    expect(turnedDown?.input).toHaveLength(200);
    expect(turnedDown?.reason).toBe("");
  });
});

describe("workerArgs", () => {
  test("always restricted, never asking, settings and tools from the set", () => {
    const args = workerArgs({ set: EDIT_TOOLS });
    ["--restricted", "--strict-mcp-config", "--no-session-persistence", "--verbose"].forEach((flag) => expect(args).toContain(flag));
    const valueOf = (flag: string) => args[args.indexOf(flag) + 1];
    expect(valueOf("--permission-mode")).toBe("dontAsk");
    expect(valueOf("--permission-prompts")).toBe("none");
    expect(valueOf("--setting-sources")).toBe("");
    expect(valueOf("--output-format")).toBe("stream-json");
    expect(valueOf("--tools")).toBe("Read,Grep,Glob,Edit,Write,NotebookEdit");
    expect(valueOf("--allowedTools")).toBe("Edit,Write,NotebookEdit");
    expect(JSON.parse(valueOf("--settings")!)).toEqual({ autoMemoryEnabled: false });
    expect(args).not.toContain("--model");
    expect(args).not.toContain("--effort");
  });

  test("a read set allows nothing by name; settings given win; a model is passed on", () => {
    const args = workerArgs({ set: READ_TOOLS, settings: { autoMemoryEnabled: true, other: 1 }, model: "haiku" });
    expect(args).not.toContain("--allowedTools");
    expect(JSON.parse(args[args.indexOf("--settings") + 1]!)).toEqual({ autoMemoryEnabled: true, other: 1 });
    expect(args.slice(-2)).toEqual(["--model", "haiku"]);
  });

  test("an effort is passed on", () => {
    const args = workerArgs({ set: READ_TOOLS, model: "opus", effort: "high" });
    expect(args.slice(-4)).toEqual(["--model", "opus", "--effort", "high"]);
  });
});
