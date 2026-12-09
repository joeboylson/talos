import { describe, expect, test } from "bun:test";
import { buildMachineSummaries, chooseMachinesToPing, chooseSessionName, type MachineReport } from "../../connections";

const machine = (machineId: string, machineName: string, ownerPersonId: string) => ({
  machineId,
  machineName,
  ownerPersonId,
  keyHash: "hash",
  pairedAtMs: 0,
});

const MACHINES = [machine("2", "spark", "joe"), machine("1", "atlas", "joe"), machine("3", "laptop", "sam")];
const SPARK_REPORT: MachineReport = {
  folders: [{ folderName: "talos", path: "/home/joe/talos" }],
  recentFolders: [{ path: "/home/joe/talos/docs", startedAtMs: 1 }],
  sessions: [{ sessionId: "fix-login", name: "fix-login", folderName: "talos", path: "/work", state: "idle", asks: {}, openOutputs: [], account: "work" }],
  accounts: { accounts: [{ name: "work", limits: [{ name: "five-hour", percent: 40, resetsAtMs: 5 }], readAtMs: 1 }], current: "work", reason: "held", rules: null },
};
const EMPTY_REPORT: MachineReport = { folders: [], recentFolders: [], sessions: [], accounts: null };

test("a person sees only their own machines, sorted, with what each one last reported, and no key hashes", () => {
  const reports = new Map([
    ["2", SPARK_REPORT],
    ["3", EMPTY_REPORT],
  ]);
  expect(buildMachineSummaries(MACHINES, reports, new Set(["2", "3"]), "joe")).toEqual([
    { machineId: "1", machineName: "atlas", isConnected: false, areFoldersReady: false, folders: null, recentFolders: null, sessions: null, accounts: null },
    { machineId: "2", machineName: "spark", isConnected: true, areFoldersReady: false, ...SPARK_REPORT },
  ]);
});

test("a machine that went offline keeps its last report, marked not connected", () => {
  expect(buildMachineSummaries(MACHINES, new Map([["2", SPARK_REPORT]]), new Set(), "joe")[1]).toEqual({
    machineId: "2",
    machineName: "spark",
    isConnected: false,
    areFoldersReady: false,
    ...SPARK_REPORT,
  });
});

test("another person sees none of Joe's machines", () => {
  const reports = new Map([
    ["1", EMPTY_REPORT],
    ["2", EMPTY_REPORT],
    ["3", EMPTY_REPORT],
  ]);
  expect(buildMachineSummaries(MACHINES, reports, new Set(["1", "2", "3"]), "sam")).toEqual([
    { machineId: "3", machineName: "laptop", isConnected: true, areFoldersReady: false, folders: [], recentFolders: [], sessions: [], accounts: null },
  ]);
});

test("someone with no machines sees an empty list", () => {
  expect(buildMachineSummaries(MACHINES, new Map(), new Set(), "new-person")).toEqual([]);
});

describe("chooseMachinesToPing", () => {
  test("no machine asked for pings all connected machines", () => {
    expect(chooseMachinesToPing(["1", "2"])).toEqual(["1", "2"]);
  });

  test("one machine asked for pings only that one", () => {
    expect(chooseMachinesToPing(["1", "2"], "2")).toEqual(["2"]);
  });

  test("a machine that isn't connected, or isn't theirs, gets no ping", () => {
    expect(chooseMachinesToPing(["1", "2"], "someone-elses")).toEqual([]);
  });

  test("nothing connected means nothing to ping", () => {
    expect(chooseMachinesToPing([])).toEqual([]);
    expect(chooseMachinesToPing([], "1")).toEqual([]);
  });
});

describe("chooseSessionName", () => {
  test("uses the typed name as typed, trimmed, with line breaks made spaces", () => {
    expect(chooseSessionName(" Fix Login @ home\n", undefined, "talos")).toBe("Fix Login @ home");
  });

  test("no name, or a blank one, uses the subfolder's, then the folder's", () => {
    expect(chooseSessionName(undefined, "My App", "talos")).toBe("My App");
    expect(chooseSessionName("   ", undefined, "talos")).toBe("talos");
  });
});
