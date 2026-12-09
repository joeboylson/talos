import { describe, expect, test } from "bun:test";
import { barText, entryBlock, isTurnRunning, pendingMessages, permissionParts, readTyped, reportedStatus, statusParts, withoutSaved, type Block, type Part } from "../../attach-view";
import { HANDOFF_REQUEST_TEXT, HANDOFF_RESUME_START } from "talos-shared";
import { STATUS_KIND } from "../../session-outputs";
import type { SessionEntry, SessionSummary } from "../../talos-sessions";

const session = (changes: Partial<SessionSummary> = {}): SessionSummary => ({ sessionId: "fix", name: "fix", folderName: "talos", path: "/work", state: "idle", asks: {}, openOutputs: [], isTurnOver: true, ...changes });
const decision = { id: "q1", kind: "decision", fields: { question: "Tabs or spaces?", choices: ["Tabs", "Spaces"] }, atMs: 1 };
const asking = session({ state: "needs-you", isTurnOver: false, permissionAsks: [{ id: "tu1", tool: "Bash", details: [{ name: "command", text: "rm -rf build" }] }] });
const questioned = session({ state: "needs-you", openOutputs: [decision] });

const textOf = (parts: readonly Part[]) => parts.map(({ text }) => text).join("");

describe("each entry as a block", () => {
  test.each([
    ["a message, with its images", { kind: "prompt", entryId: "e", position: 0, text: "look\nhere", imageCount: 2 }, "person", "look\nhere"],
    ["an answer talos sent for a click, as the choice", { kind: "prompt", entryId: "e", position: 0, text: "Answer to 0f8fad5b-d9cb-469f-a165-70867728950e: Tabs", imageCount: 0 }, "person", "Tabs"],
    ["talos's status request", { kind: "prompt", entryId: "e", position: 0, text: STATUS_KIND.requestText!, imageCount: 0 }, "note", "asked for a status"],
    ["talos's request for a handoff note", { kind: "prompt", entryId: "e", position: 0, text: HANDOFF_REQUEST_TEXT, imageCount: 0 }, "note", "handing off"],
    ["its message to pick up", { kind: "prompt", entryId: "e", position: 0, text: `${HANDOFF_RESUME_START}/n.md`, imageCount: 0 }, "note", "picked up"],
    ["Claude's words", { kind: "text", entryId: "e", position: 0, text: "done\nall good" }, "claude", "done\nall good"],
    ["a tool call that finished", { kind: "tool", entryId: "e", position: 0, toolName: "Bash", summary: "ls", outcome: "done" }, "tool", "✓ Bash ls"],
    ["a tool call that failed", { kind: "tool", entryId: "e", position: 0, toolName: "Edit", summary: "a.ts", outcome: "failed" }, "tool", "✗ Edit a.ts"],
    ["an image, with its path made safe to print", { kind: "output", entryId: "e", position: 0, outputKind: "image", fields: { path: "/w/\u001b.png", caption: "Shelf" } }, "note", "[image] Shelf /w/\\u{1b}.png"],
    ["a question with its choices", { kind: "output", entryId: "e", position: 0, outputKind: "decision", fields: decision.fields }, "question", "? Tabs or spaces?\n1 Tabs\n2 Spaces"],
    ["something dropped", { kind: "dropped", entryId: "e", position: 0, droppedKind: "text", reason: "too long" }, "note", "something here failed its check: too long"],
  ] as [string, SessionEntry, Block["look"], string][])("%s", (_name, entry, look, text) => {
    const block = entryBlock(entry)!;
    expect([block.look, "markdown" in block ? block.markdown : textOf(block.parts)]).toEqual([look, text]);
  });
  test("a message says how many images came with it", () => {
    expect(entryBlock({ kind: "prompt", entryId: "e", position: 0, text: "look", imageCount: 2 })).toEqual({ look: "person", markdown: "look", imageCount: 2 });
  });
  test("a tool call still running shows nothing yet (the status line names it)", () => {
    expect(entryBlock({ kind: "tool", entryId: "e", position: 0, toolName: "Bash", summary: "ls", outcome: "running" })).toBeNull();
  });
});

describe("the status line says what it waits on", () => {
  test.each([
    ["a permission question, first", asking, "█ allow? y/n"],
    ["an open question once its turn is over", questioned, "█ answer 1-2"],
    ["a running turn", session({ state: "working", isTurnOver: false }), "░▒█ working"],
    ["one Claude Code started, its link lost", session({ state: "working", isTurnOver: false, isSelfStarted: true, link: "lost" }), "░▒█ working · by Claude Code · link lost"],
    ["nothing", session(), "█ ready"],
  ])("%s", (_name, summary, text) => {
    expect(textOf(statusParts(summary))).toBe(text);
  });
  test("how full the conversation is shows after the state, in yellow from the warning, and so does a handoff", () => {
    const handoffSettings = { isAuto: true, warnPercent: 60, autoPercent: 80, timing: "after-task" as const };
    const at = (usedTokens: number, changes: Partial<SessionSummary> = {}) => statusParts(session({ context: { usedTokens, maxTokens: 1_000_000 }, handoffSettings, ...changes }));
    expect(textOf(at(34_166))).toBe("█ ready · 3% of 1M");
    expect(at(599_999).some(({ color }) => color === "yellow")).toBe(false);
    expect(at(600_000).find(({ color }) => color === "yellow")?.text).toBe(" · 60% of 1M");
    expect(textOf(at(800_000, { state: "working", handoff: "wanted" }))).toBe("░▒█ working · 80% of 1M · hands off after this");
    expect(textOf(at(800_000, { state: "working", handoff: "writing" }))).toBe("░▒█ working · 80% of 1M · handing off");
  });
  test("a running turn names the tool running now", () => {
    expect(textOf(statusParts(session({ state: "working", isTurnOver: false }), "Bash bun test"))).toBe("░▒█ Bash bun test");
  });
  test("a permission question says what it's for", () => {
    expect(textOf(permissionParts("Bash", []))).toBe("? Allow Bash? all of it is above (Page Up) y/n");
    expect(textOf(permissionParts("Write", null))).toBe("? Write can't all be shown, so it can't be allowed. n to deny");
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

test("what waits shows first, from anywhere, and can be sent now while a turn runs; what's on its way can't", () => {
  const waitingMessages = [{ id: "w1", text: "from a phone" }, { id: "w2", text: "from here" }];
  const sent = [{ requestId: "1", text: "from here", problem: "cut off" }, { requestId: "2", text: "on its way" }, { requestId: "3", text: "failed", problem: "too many" }];
  // "from here" is waiting after all, so its problem isn't one.
  expect(pendingMessages(session({ state: "working", isTurnOver: false, waitingMessages }), sent)).toEqual([
    { text: "from a phone", id: "w1" },
    { text: "from here", id: "w2" },
    { text: "on its way" },
    { text: "failed", problem: "too many" },
  ]);
  expect(pendingMessages(session({ waitingMessages }), []).some(({ id }) => id)).toBe(false);
  expect(pendingMessages(null, [{ requestId: "1", text: "early" }])).toEqual([{ text: "early" }]);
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

describe("progress in the terminal", () => {
  test.each([
    ["all done", { done: 79, doing: 0, total: 79 }, "████████████████████████"],
    ["some of each", { done: 36, doing: 20, total: 66 }, "█████████████▒▒▒▒▒▒▒░░░░"],
    ["a little done", { done: 4, doing: 33, total: 66 }, "█▒▒▒▒▒▒▒▒▒▒▒▒░░░░░░░░░░░"],
    ["none started", { done: 0, doing: 0, total: 5 }, "░".repeat(24)],
    ["too little for a cell still shows", { done: 1, doing: 1, total: 1000 }, `█▒${"░".repeat(22)}`],
    ["nearly done isn't full", { done: 999, doing: 0, total: 1000 }, `${"█".repeat(23)}░`],
    ["the last one being worked on", { done: 999, doing: 1, total: 1000 }, `${"█".repeat(23)}▒`],
  ])("%s", (_name, bar, text) => {
    expect(barText(bar)).toBe(text);
  });

  test("every bar is as wide as the rest, whatever its numbers", () => {
    const totals = Array.from({ length: 60 }, (_, index) => index + 1);
    const widths = totals.flatMap((total) =>
      Array.from({ length: total + 1 }, (_, done) => [0, 1, total - done].filter((doing) => done + doing <= total).map((doing) => barText({ done, doing, total }).length)).flat(),
    );
    expect(new Set(widths)).toEqual(new Set([24]));
  });

  test("a report lines up its labels", () => {
    const fields = {
      bars: [{ label: "L1", done: 79, doing: 0, total: 79 }, { label: "L2 proof", done: 4, doing: 33, total: 66 }],
      counts: [{ label: "going", count: 9 }, { label: "waiting", count: 3 }],
      notes: [{ label: "Did", text: "Merged #647" }, { label: "Waiting", text: "#642 tests" }],
    };
    const block = entryBlock({ kind: "output", entryId: "e", position: 0, outputKind: "progress", fields });
    expect(block?.look).toBe("progress");
    expect(textOf((block as { parts: Part[] }).parts).split("\n")).toEqual([
      "9 going · 3 waiting",
      "L1       ████████████████████████ 79/79 100%",
      "L2 proof █▒▒▒▒▒▒▒▒▒▒▒▒░░░░░░░░░░░ 4/66 6%",
      "Did     Merged #647",
      "Waiting #642 tests",
    ]);
  });
});
