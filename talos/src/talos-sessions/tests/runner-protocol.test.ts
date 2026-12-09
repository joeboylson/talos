import { describe, expect, test } from "bun:test";
import { encodeRunnerEvent, parseRunnerEvent, type RunnerEvent } from "../client/runner-protocol";

describe("the runner's event stream", () => {
  const sessions = [{ sessionId: "fix", name: "fix", folderName: "talos", path: "/work", state: "idle", asks: {}, openOutputs: [] }] as const;
  test.each([
    ["the session list", { type: "sessions", sessions }],
    ["a session's entries", { type: "session-entries", sessionId: "fix", entries: [{ kind: "text", position: 0, entryId: "a", text: "hi" }] }],
    ["a notice", { type: "notice", sessionId: "fix", message: "An answer was dropped" }],
    ["usage limits", { type: "usage-limits", sessionId: "fix", limits: { five_hour: { percent: 15, resetsAtMs: 1796855400000 }, seven_day: { percent: 73, resetsAtMs: null } } }],
  ])("%s comes back as it went", (_name, runnerEvent) => {
    const line = encodeRunnerEvent(runnerEvent as RunnerEvent);
    expect(line.indexOf("\n")).toBe(line.length - 1);
    expect(parseRunnerEvent(line.trimEnd())).toEqual(runnerEvent as RunnerEvent);
  });
  test.each([
    ["not JSON", "{"],
    ["not an object", "5"],
    ["an unknown type", JSON.stringify({ type: "other" })],
    ["a session list that isn't a list", JSON.stringify({ type: "sessions", sessions: {} })],
    ["entries with no session name", JSON.stringify({ type: "session-entries", entries: [] })],
    ["entries that aren't a list", JSON.stringify({ type: "session-entries", sessionId: "fix", entries: {} })],
    ["a notice whose message isn't text", JSON.stringify({ type: "notice", sessionId: "fix", message: 5 })],
    ["a notice with no session name", JSON.stringify({ type: "notice", message: "x" })],
    ["usage limits with a percent that isn't a number", JSON.stringify({ type: "usage-limits", sessionId: "fix", limits: { five_hour: { percent: "15", resetsAtMs: null } } })],
    ["usage limits with no session name", JSON.stringify({ type: "usage-limits", limits: {} })],
  ])("%s is turned down", (_name, line) => {
    expect(parseRunnerEvent(line)).toBeNull();
  });
});
