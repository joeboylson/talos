import { describe, expect, test } from "bun:test";
import { LIMITS, type MachineSummary } from "talos-shared";
import { groupSessionRows, buildSessionRows, findSessionRow, removeAnsweredPrompt, type SessionRow } from "../../session-rows";

const machine = (machineName: string, sessions: MachineSummary["sessions"]): MachineSummary => ({
  machineId: `${machineName}-id`,
  machineName,
  isConnected: sessions !== null,
  areFoldersReady: false,
  folders: [],
  recentFolders: [],
  sessions,
  accounts: null,
});

const MACHINES = [
  machine("spark", [
    {
      sessionId: "fix-login",
      name: "Fix login",
      folderName: "talos",
      path: "/work",
      state: "working",
      asks: { status: { state: "answered", atMs: 1, latest: { state: "stuck", note: "blocked on the API" } } },
      openOutputs: [],
    },
  ]),
  machine("atlas", [
    { sessionId: "web", name: "web", folderName: "website", path: "/work", state: "idle", asks: {}, openOutputs: [], account: "work" },
    { sessionId: "api", name: "api", folderName: "talos", path: "/work", state: "needs-you", asks: {}, openOutputs: [] },
  ]),
  machine("laptop", null),
];

test("lists every connected machine's sessions, by machine then session", () => {
  expect(buildSessionRows(MACHINES).map((row) => `${row.machineName}/${row.sessionId}/${row.state}`)).toEqual([
    "atlas/api/needs-you",
    "atlas/web/idle",
    "spark/fix-login/working",
  ]);
});

test("a session row carries the account it runs on, and none when it has none", () => {
  expect(findSessionRow(MACHINES, "atlas", "web")?.account).toBe("work");
  expect(findSessionRow(MACHINES, "atlas", "api")).not.toHaveProperty("account");
});

test("findSessionRow finds by machine and session name", () => {
  expect(findSessionRow(MACHINES, "spark", "fix-login")?.machineId).toBe("spark-id");
  expect(findSessionRow(MACHINES, "spark", "web")).toBeNull();
});

describe("removeAnsweredPrompt", () => {
  const waiting = (text: string, imageCount = 0) => ({ text, imagePreviewUrls: Array.from({ length: imageCount }, () => "blob:x") });
  const saved = (text: string, imageCount = 0) => ({ kind: "prompt", position: 0, entryId: "e", text, imageCount }) as const;

  test("clears the first matching waiting message only", () => {
    expect(removeAnsweredPrompt([waiting("hi"), waiting("again"), waiting("hi")], saved("hi"))).toEqual([
      waiting("again"),
      waiting("hi"),
    ]);
  });

  test("leaves waiting messages alone for one typed in the terminal", () => {
    expect(removeAnsweredPrompt([waiting("hi")], saved("typed in the terminal"))).toEqual([waiting("hi")]);
  });

  test("matches the number of images too", () => {
    expect(removeAnsweredPrompt([waiting("look", 1), waiting("look", 2)], saved("look", 2))).toEqual([waiting("look", 1)]);
    expect(removeAnsweredPrompt([waiting("", 1)], saved("", 1))).toEqual([]);
  });

  test("a saved message with fewer images leaves one with more waiting", () => {
    expect(removeAnsweredPrompt([waiting("look", 2)], saved("look", 1))).toEqual([waiting("look", 2)]);
  });

  test("matches a saved message that ends in spaces or a new line", () => {
    expect(removeAnsweredPrompt([waiting("hi")], saved("hi \n"))).toEqual([]);
  });

  test("matches a message with control characters the session runner strips (copied terminal colours)", () => {
    expect(removeAnsweredPrompt([waiting("\x1b[31merror\x1b[0m\fhere")], saved("[31merror[0mhere"))).toEqual([]);
  });

  test("matches a message past the saved length whose cut lands on whitespace", () => {
    const sentText = `${"x".repeat(LIMITS.maxEntryTextLength - 1)}\n${"y".repeat(5000)}`;
    const savedText = sentText.slice(0, LIMITS.maxEntryTextLength).trim();
    expect(removeAnsweredPrompt([waiting(sentText)], saved(savedText))).toEqual([]);
  });
});

test("buildSessionRows carries a session's reported status", () => {
  const rows = buildSessionRows(MACHINES);
  const fix = rows.find((r) => r.sessionId === "fix-login");
  expect(fix?.status).toEqual({ state: "stuck", note: "blocked on the API", atMs: 1 });
  const withoutStatus = rows.find((r) => r.sessionId === "web");
  expect(withoutStatus).toBeDefined();
  expect(withoutStatus).not.toHaveProperty("status");
});

test("buildSessionRows carries a session's open decision", () => {
  const decision = { id: "d1", question: "Which database?", choices: ["Postgres", "SQLite"], atMs: 2 };
  const openOutputs = [{ id: "d1", kind: "decision", fields: { question: decision.question, choices: decision.choices }, atMs: 2 }];
  const machine = { ...MACHINES[0], sessions: [{ sessionId: "pick-db", name: "pick-db", folderName: "talos", path: "/work", state: "needs-you" as const, asks: {}, openOutputs }] };
  expect(buildSessionRows([machine])[0]?.decision).toEqual(decision);
});

test("sessions are grouped with what needs the person first, and an offline machine's on their own", () => {
  const row = (sessionId: string, state: SessionRow["state"], isMachineConnected = true) => ({ sessionId, state, isMachineConnected }) as SessionRow;
  const groups = groupSessionRows([row("a", "idle"), row("b", "needs-you"), row("c", "starting"), row("d", "needs-you", false), row("e", "working"), row("f", "needs-you")]);
  expect(groups.map(({ group, rows }) => [group, rows.map(({ sessionId }) => sessionId)])).toEqual([
    ["Needs you", ["b", "f"]],
    ["Working", ["c", "e"]],
    ["Ready", ["a"]],
    ["Offline", ["d"]],
  ]);
  expect(groupSessionRows([])).toEqual([]);
});
