import { describe, expect, test } from "bun:test";
import { LIMITS, SESSION_STATES, isIdentifierName as sharedIsIdentifierName, readHandoffSettings as sharedReadHandoffSettings, readSessionEntries as sharedReadSessionEntries, readSessionList as sharedReadSessionList } from "talos-shared";
import { COPIED_LIMITS, isIdentifierName, readHandoffSettings, readSessionEntries, readSessionList } from "../../talos-sessions";

// talos-sessions can't import talos-shared, so it keeps copies of what both
// check. These fail if a copy drifts from talos-shared's.
describe("talos-sessions' copies of talos-shared's rules", () => {
  test.each(Object.entries(COPIED_LIMITS))("%s matches", (name, value) => {
    expect(value).toBe(LIMITS[name as keyof typeof LIMITS]);
  });

  const names = ["fix-login", "a", "a1-b2", "x".repeat(40), "x".repeat(41), "", "Fix", "-a", "a-", "a--b", "a_b", "../x", "a.local", "unnamed", 7, null];
  test.each(names.map((name) => [name]))("the name rule agrees on %p", (name) => {
    expect(isIdentifierName(name)).toBe(sharedIsIdentifierName(name));
  });

  const entryLists = [
    [{ kind: "text", position: 0, entryId: "a", text: "hi" }, { kind: "prompt", position: 0, entryId: "b", text: "x", imageCount: 2 }],
    [{ kind: "tool", position: 0, entryId: "c", toolName: "Bash", summary: "ls", outcome: "done" }, { kind: "dropped", position: 0, entryId: "d", droppedKind: "text", reason: "x" }],
    [{ kind: "text", position: 0, entryId: 5, text: "hi" }, { kind: "text", position: 0, entryId: "e", text: "x".repeat(LIMITS.maxEntryTextLength + 1) }, { kind: "other" }],
    Array.from({ length: LIMITS.maxDroppedPerBatch + 3 }, (_, index) => ({ kind: "text", position: 0, entryId: `f${index}`, text: 1 })),
    Array.from({ length: LIMITS.maxDroppedPerBatch + 3 }, () => ({})),
    [{ kind: "output", position: 0, entryId: "g", outputKind: "decision", fields: { text: "é".repeat(LIMITS.maxOutputFieldsBytes / 2) } }],
    null,
  ];
  test.each(entryLists.map((entries) => [entries]))("the entry check agrees on %#", (entries) => {
    expect(readSessionEntries(entries) as unknown).toEqual(sharedReadSessionEntries(entries));
  });

  const settings = { isAuto: true, warnPercent: 60, autoPercent: 80, timing: "after-task" };
  const HANDOFF_SETTINGS = [
    settings,
    { ...settings, extra: 1 },
    { ...settings, isAuto: "yes" },
    { ...settings, timing: "now" },
    ...[0, 1, 1.5, 80, 81, 95, 96].flatMap((warnPercent) => [{ ...settings, warnPercent }, { ...settings, warnPercent, isAuto: false }]),
    ...[19, 20, 59, 95, 96].map((autoPercent) => ({ ...settings, autoPercent })),
    null,
  ];
  const summaryOf = (fields: object) => ({ sessionId: "s", name: "s", folderName: "f", path: "/f", asks: {}, openOutputs: [], ...fields });
  const sessionLists = [
    [...SESSION_STATES, "made-up"].map((state) => summaryOf({ state })),
    [summaryOf({ state: "idle", link: "linked" }), summaryOf({ state: "idle", link: "lost" }), summaryOf({ state: "idle", link: "made-up" })],
    [summaryOf({ state: "working", isSelfStarted: true }), summaryOf({ state: "working", isSelfStarted: "yes" }), summaryOf({ state: "idle", isTurnOver: false })],
    [{ usedTokens: 5, maxTokens: 10 }, { usedTokens: -1, maxTokens: 10 }, { usedTokens: 1, maxTokens: 0 }, { usedTokens: 1.5, maxTokens: 10 }, "5", null].map((context) => summaryOf({ state: "idle", context })),
    ["wanted", "writing", "clearing", "made-up", 5].map((handoff) => summaryOf({ state: "idle", handoff })),
    HANDOFF_SETTINGS.map((handoffSettings) => summaryOf({ state: "idle", handoffSettings })),
    [[{ id: "w", text: "hi", extra: 1 }], ["old"], [{ id: "w" }]].map((waitingMessages) => summaryOf({ state: "idle", waitingMessages })),
  ];
  test.each(HANDOFF_SETTINGS.map((settings) => [settings]))("the handoff settings check agrees on %p", (settings) => {
    expect(readHandoffSettings(settings)).toEqual(sharedReadHandoffSettings(settings));
  });
  test.each(sessionLists.map((list) => [list]))("the session list check agrees on %#", (list) => {
    const read = readSessionList(list);
    // Two readers that both dropped everything would agree too.
    expect(read?.length).toBeGreaterThan(0);
    expect(read as unknown).toEqual(sharedReadSessionList(list));
  });

  test.each([[undefined], [5], [""], ["/".repeat(LIMITS.maxPathLength + 1)]])("a session with the path %p is left out by both", (path) => {
    expect(readSessionList([summaryOf({ state: "idle", path })])).toEqual([]);
    expect(sharedReadSessionList([summaryOf({ state: "idle", path })])).toEqual([]);
  });

  const asked = { question: "Which?", header: "", options: [{ label: "A", description: "" }], multiSelect: true };
  test.each([[[asked]], [[asked, {}]], [[]], ["none"], [Array(LIMITS.maxAskedQuestions + 1).fill(asked)], [[{ ...asked, options: Array(LIMITS.maxQuestionOptions + 1).fill({ label: "A", description: "" }) }]]])(
    "the check of Claude's questions agrees on %#",
    (questions) => {
      const list = [{ sessionId: "fix", name: "fix", folderName: "talos", path: "/work", state: "needs-you", permissionAsks: [{ id: "t1", tool: "AskUserQuestion", details: null, questions }] }];
      expect(readSessionList(list)?.[0]?.permissionAsks as unknown).toEqual(sharedReadSessionList(list)?.[0]?.permissionAsks);
    },
  );

  const detail = { name: "command", text: "ls" };
  test.each([
    [[detail], [detail]],
    [[], []],
    [[{ ...detail, extra: 1 }], [detail]],
    [[detail, { name: "command" }], null],
    [[{ name: "a", text: "é".repeat(LIMITS.maxCallDetailsBytes / 2) }], null],
    ["ls", null],
    [undefined, null],
  ])("the check of what a call would do agrees on %#: all of it, or none", (details, expected) => {
    const list = [summaryOf({ state: "needs-you", permissionAsks: [{ id: "t1", tool: "Bash", summary: "ls", details }] })];
    expect(readSessionList(list)?.[0]?.permissionAsks).toEqual([{ id: "t1", tool: "Bash", details: expected }]);
    expect(sharedReadSessionList(list)?.[0]?.permissionAsks).toEqual([{ id: "t1", tool: "Bash", details: expected }]);
  });

  const latest = { id: "p1", fields: { a: 1 }, atMs: 5 };
  test.each([[{ progress: latest }], [{ progress: { ...latest, atMs: "5" }, other: latest }], [{ progress: { ...latest, fields: { text: "x".repeat(LIMITS.maxOutputFieldsBytes) } } }], [{ progress: null }], [[latest]], ["none"], [null]])(
    "the check of the newest outputs agrees on %#",
    (latestOutputs) => {
      const list = [summaryOf({ state: "idle", latestOutputs })];
      expect(readSessionList(list)).toHaveLength(1);
      expect(readSessionList(list) as unknown).toEqual(sharedReadSessionList(list));
    },
  );
});
