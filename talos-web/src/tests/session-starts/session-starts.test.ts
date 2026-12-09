import { expect, test } from "bun:test";
import type { MachineSummary } from "talos-shared";
import {
  applyStartAnswer, beginStart, describeStart, failUnsent, forgetStart, giveUpStart, loseAnswers, matchStartedRows, unseenTrouble, unsettledStart, watchStart, type SessionStarts,
} from "../../session-starts";

const TARGET = { machineId: "m1", place: { folderName: "code", folderPath: "/x/code", subfolderPath: ["web"] } };
const STARTING = beginStart({}, "r1", TARGET);
const STARTED = { type: "session-started" as const, requestId: "r1", sessionId: "web" };
const failed = (problem: "slow" | "unknown" | "already-running") => ({ type: "start-failed" as const, requestId: "r1", problem });
const machinesWith = (...sessionIds: string[]): MachineSummary[] => [
  {
    machineId: "m1", machineName: "atlas", isConnected: true, areFoldersReady: true, folders: [], recentFolders: [], accounts: null,
    sessions: sessionIds.map((sessionId) => ({ sessionId, name: sessionId, folderName: "code", path: "/x/code/web", state: "idle" as const, asks: {}, openOutputs: [] })),
  },
];
const phaseOf = (starts: SessionStarts) => starts.r1?.phase;

test("it's ready once both the answer and the row have come, in either order", () => {
  const answered = applyStartAnswer(STARTING, STARTED, machinesWith());
  expect(phaseOf(answered)).toBe("started");
  expect(phaseOf(matchStartedRows(answered, machinesWith("other")))).toBe("started");
  expect(phaseOf(matchStartedRows(answered, machinesWith("web")))).toBe("ready");
  expect(phaseOf(matchStartedRows(STARTING, machinesWith("web")))).toBe("starting");
  expect(phaseOf(applyStartAnswer(STARTING, STARTED, machinesWith("web")))).toBe("ready");
});

test("another machine's session with the same name isn't its row", () => {
  const elsewhere = machinesWith("web").map((machine) => ({ ...machine, machineId: "m2" }));
  expect(phaseOf(applyStartAnswer(STARTING, STARTED, elsewhere))).toBe("started");
});

test("a sure refusal failed; an unclear one may have started", () => {
  expect(describeStart(applyStartAnswer(STARTING, failed("slow"), null).r1!)).toBe("Disk not answering");
  expect(describeStart(applyStartAnswer(STARTING, failed("unknown"), null).r1!)).toBe("May have started");
  expect(describeStart(failUnsent(STARTING, "r1").r1!)).toBe("Not connected");
  expect(describeStart(applyStartAnswer(STARTING, failed("already-running"), null).r1!)).toBe("Already running");
});

test("no answer, a dropped connection or no row in time: it may have started", () => {
  expect(phaseOf(giveUpStart(STARTING, "r1", "starting"))).toBe("unknown");
  expect(phaseOf(loseAnswers(STARTING))).toBe("unknown");
  const answered = applyStartAnswer(STARTING, STARTED, null);
  expect(phaseOf(loseAnswers(answered))).toBe("started");
  expect(phaseOf(giveUpStart(answered, "r1", "starting"))).toBe("started");
  expect(phaseOf(giveUpStart(answered, "r1", "started"))).toBe("unknown");
});

test("a late answer or row still settles it; nothing changes one that's settled", () => {
  expect(phaseOf(applyStartAnswer(loseAnswers(STARTING), STARTED, machinesWith("web")))).toBe("ready");
  const noRow = giveUpStart(applyStartAnswer(STARTING, STARTED, null), "r1", "started");
  expect(phaseOf(matchStartedRows(noRow, machinesWith("web")))).toBe("ready");
  const ready = applyStartAnswer(STARTING, STARTED, machinesWith("web"));
  expect(applyStartAnswer(ready, failed("slow"), null)).toBe(ready);
  expect(phaseOf(matchStartedRows(ready, machinesWith()))).toBe("ready");
  expect(applyStartAnswer({}, STARTED, null)).toEqual({});
});

test("a place has one start at a time, until it's settled or dismissed", () => {
  const isUnsettled = (starts: SessionStarts) => unsettledStart(starts, TARGET) !== undefined;
  expect(isUnsettled(STARTING)).toBe(true);
  expect(isUnsettled(loseAnswers(STARTING))).toBe(true);
  expect(isUnsettled(forgetStart(loseAnswers(STARTING), "r1"))).toBe(false);
  expect(isUnsettled(applyStartAnswer(STARTING, failed("slow"), null))).toBe(false);
  expect(unsettledStart(STARTING, { ...TARGET, machineId: "m2" })).toBeUndefined();
});

test("trouble shows on the page only once its dialog has closed, and only if something went wrong", () => {
  const refused = applyStartAnswer(STARTING, failed("slow"), null);
  expect(unseenTrouble(refused)).toEqual([]);
  expect(unseenTrouble(watchStart(refused, "r1", false))).toHaveLength(1);
  expect(unseenTrouble(watchStart(STARTING, "r1", false))).toEqual([]);
  expect(unseenTrouble(watchStart(applyStartAnswer(STARTING, STARTED, machinesWith("web")), "r1", false))).toEqual([]);
});
