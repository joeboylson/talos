import { describe, expect, test } from "bun:test";
import { entryBlock, isTurnRunning, permissionParts, readTyped, reportedStatus, statusParts, withoutSaved, type Block, type Part } from "../../attach-view";
import { STATUS_KIND } from "../../session-outputs";
import type { SessionEntry, SessionSummary } from "../../talos-sessions";

const session = (changes: Partial<SessionSummary> = {}): SessionSummary => ({ sessionName: "fix", folderName: "talos", path: "/work", state: "idle", asks: {}, openOutputs: [], isTurnOver: true, ...changes });
const decision = { id: "q1", kind: "decision", fields: { question: "Tabs or spaces?", choices: ["Tabs", "Spaces"] }, atMs: 1 };
const asking = session({ state: "needs-you", isTurnOver: false, permissionAsks: [{ id: "tu1", tool: "Bash", summary: "rm -rf build" }] });
const questioned = session({ state: "needs-you", openOutputs: [decision] });

const textOf = (parts: readonly Part[]) => parts.map(({ text }) => text).join("");

describe("each entry as a block", () => {
  test.each([
    ["a message, with its images", { kind: "prompt", entryId: "e", position: 0, text: "look\nhere", imageCount: 2 }, "person", "look\nhere [2 images]"],
    ["an answer talos sent for a click, as the choice", { kind: "prompt", entryId: "e", position: 0, text: "Answer to 0f8fad5b-d9cb-469f-a165-70867728950e: Tabs", imageCount: 0 }, "person", "Tabs"],
    ["talos's status request", { kind: "prompt", entryId: "e", position: 0, text: STATUS_KIND.requestText!, imageCount: 0 }, "note", "asked for a status"],
    ["Claude's words", { kind: "text", entryId: "e", position: 0, text: "done\nall good" }, "claude", "done\nall good"],
    ["a tool call that finished", { kind: "tool", entryId: "e", position: 0, toolName: "Bash", summary: "ls", outcome: "done" }, "tool", "✓ Bash ls"],
    ["a tool call that failed", { kind: "tool", entryId: "e", position: 0, toolName: "Edit", summary: "a.ts", outcome: "failed" }, "tool", "✗ Edit a.ts"],
    ["a question with its choices", { kind: "output", entryId: "e", position: 0, outputKind: "decision", fields: decision.fields }, "question", "? Tabs or spaces?\n1 Tabs\n2 Spaces"],
    ["something dropped", { kind: "dropped", entryId: "e", position: 0, droppedKind: "text", reason: "too long" }, "note", "something here failed its check: too long"],
  ] as [string, SessionEntry, Block["look"], string][])("%s", (_name, entry, look, text) => {
    const block = entryBlock(entry)!;
    expect([block.look, textOf(block.parts)]).toEqual([look, text]);
  });
  test("a tool call still running shows nothing yet (the status line names it)", () => {
    expect(entryBlock({ kind: "tool", entryId: "e", position: 0, toolName: "Bash", summary: "ls", outcome: "running" })).toBeNull();
  });
});

describe("the status line says what it waits on", () => {
  test.each([
    ["a permission question, first", asking, "● allow? y/n"],
    ["an open question once its turn is over", questioned, "● answer 1-2"],
    ["a running turn", session({ state: "working", isTurnOver: false }), "● working"],
    ["one Claude Code started, its link lost", session({ state: "working", isTurnOver: false, isSelfStarted: true, link: "lost" }), "● working · by Claude Code · link lost"],
    ["nothing", session(), "● ready"],
  ])("%s", (_name, summary, text) => {
    expect(textOf(statusParts(summary))).toBe(text);
  });
  test("a running turn names the tool running now", () => {
    expect(textOf(statusParts(session({ state: "working", isTurnOver: false }), "Bash bun test"))).toBe("● Bash bun test");
  });
  test("a permission question says what it's for", () => {
    expect(textOf(permissionParts("Bash", "rm -rf build"))).toBe("? Allow Bash? rm -rf build y/n");
  });
  test("the status last reported shows as the page shows it", () => {
    expect(reportedStatus(session({ asks: { status: { state: "answered", atMs: 1, latest: { state: "done", note: "tests pass" } } } }))).toBe("status: done — tests pass");
    expect(reportedStatus(session())).toBeNull();
  });
});

test("a saved message takes away one sent message with its text, as it was saved", () => {
  const sent = [{ requestId: "1", text: "again" }, { requestId: "2", text: " again\u0007 " }, { requestId: "3", text: "other" }];
  const saved = (text: string): SessionEntry => ({ kind: "prompt", entryId: text, position: 0, text, imageCount: 0 });
  expect(withoutSaved(sent, [saved("again")]).map(({ requestId }) => requestId)).toEqual(["2", "3"]);
  expect(withoutSaved(sent, [saved("again"), saved("again")]).map(({ requestId }) => requestId)).toEqual(["3"]);
  expect(withoutSaved(sent, [saved("someone else's"), { kind: "text", entryId: "t", position: 1, text: "again" }])).toBe(sent);
});

describe("a typed line", () => {
  test("y or n answers a permission question", () => {
    expect(readTyped("y", asking)).toEqual({ do: "permission", id: "tu1", isAllowed: true });
    expect(readTyped(" No ", asking)).toEqual({ do: "permission", id: "tu1", isAllowed: false });
  });
  test("a choice's number answers the open question; one out of range is a message", () => {
    expect(readTyped("2", questioned)).toEqual({ do: "answer", outputId: "q1", choice: 1 });
    expect(readTyped("3", questioned)).toEqual({ do: "send", text: "3" });
  });
  test("anything else is a message, and a blank line is nothing", () => {
    expect(readTyped("yes please, and add tests", asking)).toEqual({ do: "send", text: "yes please, and add tests" });
    expect(readTyped("y", session())).toEqual({ do: "send", text: "y" });
    expect(readTyped("   ", session())).toEqual({ do: "nothing" });
  });
});

test("Ctrl-C stops a turn that's running, a permission question included", () => {
  expect(isTurnRunning(session({ state: "working", isTurnOver: false }))).toBe(true);
  expect(isTurnRunning(asking)).toBe(true);
  expect(isTurnRunning(questioned)).toBe(false);
});
