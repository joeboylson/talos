import { expect, test } from "bun:test";
import { defaultWorkerName, fromSessionOf, readPermissionSet, readTimeout } from "../../workers/workers-commands";
import { endedLine, reportJson, summaryLine, type WorkerReport } from "../../workers/report";
import { accountWithRoom } from "../../accounts/decide";
import { NO_STATE, type SavedAccounts } from "../../accounts/store";
import { EXIT_CODES } from "../../cli";
import { KNOWN_COMMANDS, helpFor, isWorkersCommand, parseCommand } from "../../commands";

test("workers commands", () => {
  expect(parseCommand(["workers"])).toEqual({ name: "workers-list" });
  expect(parseCommand(["workers", "start", "web", "find", "the", "bug"])).toEqual({ name: "workers-start", folder: "web", message: "find the bug" });
  expect(parseCommand(["workers", "start", "~/code/web"])).toEqual({ name: "workers-start", folder: "~/code/web", message: null });
  expect(parseCommand(["workers", "web-ab12", "stop"])).toEqual({ name: "workers-stop", workerName: "web-ab12" });
  expect(parseCommand(["workers", "start"])).toEqual({ name: "unknown", typed: "workers start" });
  expect(parseCommand(["workers", "web-ab12", "stop", "now"])).toEqual({ name: "unknown", typed: "workers web-ab12 stop now" });
  expect(isWorkersCommand({ name: "workers-list" })).toBe(true);
  expect(helpFor("workers")).toContain("talos workers start <folder|path>");
  expect(KNOWN_COMMANDS).toContain("workers start");
});

test("--can is read (the default) or edit; anything else was typed wrong", () => {
  expect(readPermissionSet(undefined)).toBe("read");
  expect(readPermissionSet("edit")).toBe("edit");
  expect(() => readPermissionSet("bash")).toThrow(expect.objectContaining({ exitCode: EXIT_CODES.usage }));
});

test("--timeout is 30m unless given, in s, m or h, and 2h at most", () => {
  expect(readTimeout(undefined)).toBe(30 * 60_000);
  expect(readTimeout("90s")).toBe(90_000);
  expect(readTimeout("2h")).toBe(2 * 3_600_000);
  ["0m", "3h", "121m", "10", "m", "-5m"].forEach((typed) => expect(() => readTimeout(typed)).toThrow(expect.objectContaining({ exitCode: EXIT_CODES.usage })));
});

test("a worker is named after its folder, with four random letters or digits", () => {
  expect(defaultWorkerName("website", () => 0)).toBe("website-aaaa");
  expect(defaultWorkerName("website")).toMatch(/^website-[a-z0-9]{4}$/);
});

test("the session that started it: Claude Code's own id, and any talos id given", () => {
  expect(fromSessionOf({ CLAUDE_CODE_SESSION_ID: "c1" }, "t1")).toEqual({ claude: "c1", talos: "t1" });
  expect(fromSessionOf({}, undefined)).toBeUndefined();
  expect(fromSessionOf({ CLAUDE_CODE_SESSION_ID: "" }, "t1")).toEqual({ talos: "t1" });
});

const REPORT: WorkerReport = {
  id: "id-1",
  name: "web-ab12",
  folder: "web",
  can: "edit",
  toolsOffered: ["Read", "Edit"],
  account: null,
  outcome: "stopped",
  cause: "timeout",
  reply: "half a reply",
  turnedDown: [{ tool: "Read", input: `/etc/passwd\n${"x".repeat(300)}`, reason: "outside the folder" }],
  seconds: 12.4,
};

test("the --json report has exactly the plan's fields, inputs cut to 200", () => {
  const shown = reportJson(REPORT);
  expect(Object.keys(shown)).toEqual(["id", "name", "folder", "can", "toolsOffered", "account", "outcome", "cause", "reply", "turnedDown", "seconds"]);
  expect(shown.turnedDown[0]!.input).toHaveLength(200);
});

test("the summary says how it ended, what was turned down, on which account, and warns of half-done edits", () => {
  const line = summaryLine(REPORT);
  expect(line).toContain("worker web-ab12 stopped: its time ran out");
  expect(line).toContain("12s");
  expect(line).toContain("this machine's own login");
  expect(line).toContain("turned down 1: Read /etc/passwd x");
  expect(line).toContain("it may have left half-done changes");
  expect(line).not.toContain("\n");
  expect(summaryLine({ ...REPORT, can: "read" })).not.toContain("half-done");
  expect(summaryLine({ ...REPORT, outcome: "not-started", cause: "busy", turnedDown: [] })).toBe("talos: worker web-ab12 didn't start: 4 workers are running already (talos workers)");
});

test("an ended line never holds the message or the reply", () => {
  const line = endedLine(REPORT, 0, 1000);
  expect(JSON.stringify(line)).not.toContain("half a reply");
  expect(line).toMatchObject({ turnedDown: 1, startedAt: "1970-01-01T00:00:00.000Z", outcome: "stopped", cause: "timeout" });
});

const NOW = Date.UTC(2026, 11, 9, 12);
const usedAt = (percent: number) => ({ readAtMs: NOW, limits: { weekly: { percent, resetsAtMs: NOW + 3_600_000 } } });
const SAVED: SavedAccounts = { accounts: [{ name: "home", token: "t1", savedAtMs: 1 }, { name: "work", token: "t2", savedAtMs: 2 }], auto: null, held: null };

test("a worker's account has room by the stored usage, or there's none", () => {
  expect(accountWithRoom(SAVED, NO_STATE, "home", NOW)).toBe("home");
  expect(accountWithRoom(SAVED, { ...NO_STATE, usage: { home: usedAt(99) } }, "home", NOW)).toBe("work");
  expect(accountWithRoom(SAVED, { ...NO_STATE, usage: { home: usedAt(99), work: usedAt(100) } }, "home", NOW)).toBeNull();
  expect(accountWithRoom(SAVED, { ...NO_STATE, refused: ["home"] }, "home", NOW)).toBe("work");
  // A held account is the only one tried.
  expect(accountWithRoom({ ...SAVED, held: "home" }, { ...NO_STATE, usage: { home: usedAt(99) } }, "home", NOW)).toBeNull();
  // A limit past its reset has room again.
  expect(accountWithRoom(SAVED, { ...NO_STATE, usage: { home: { readAtMs: NOW, limits: { weekly: { percent: 100, resetsAtMs: NOW - 1 } } } } }, "home", NOW)).toBe("home");
});
