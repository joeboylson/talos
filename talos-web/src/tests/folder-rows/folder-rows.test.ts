import { expect, test } from "bun:test";
import { LIMITS, type RecentFolder } from "talos-shared";
import { addressOfPath, buildFolderRows, buildRecentFolderRows } from "../../folder-rows";

const machine = (machineName: string, folders: { folderName: string; path: string }[] | null, recentFolders: RecentFolder[] = []) => ({
  machineId: machineName,
  machineName,
  isConnected: folders !== null,
  areFoldersReady: false,
  folders,
  recentFolders,
  sessions: folders === null ? null : [],
  accounts: null,
});

test("lists every connected machine's folders, by machine then folder", () => {
  const machines = [
    machine("spark", [{ folderName: "talos", path: "/s/talos" }]),
    machine("atlas", [
      { folderName: "web", path: "/a/web" },
      { folderName: "api", path: "/a/api" },
    ]),
  ];
  const rows = buildFolderRows(machines);
  expect(rows[0]).toMatchObject({ isMachineConnected: true, target: { machineId: "atlas", place: { folderName: "api", folderPath: "/a/api", subfolderPath: [] } } });
  expect(rows.map(({ machineId, machineName, folderName, path }) => ({ machineId, machineName, folderName, path }))).toEqual([
    { machineId: "atlas", machineName: "atlas", folderName: "api", path: "/a/api" },
    { machineId: "atlas", machineName: "atlas", folderName: "web", path: "/a/web" },
    { machineId: "spark", machineName: "spark", folderName: "talos", path: "/s/talos" },
  ]);
});

test("offline machines add nothing", () => {
  expect(buildFolderRows([machine("atlas", null), machine("spark", [])])).toEqual([]);
});

test("a path sits in its own machine's deepest folder that holds it, if any does", () => {
  const atlas = machine("atlas", [{ folderName: "code", path: "/a/code" }, { folderName: "apps", path: "/a/code/apps" }]);
  expect(addressOfPath(atlas, "/a/code/apps/web")).toEqual({ machineName: "atlas", folderName: "apps", subfolderPath: ["web"] });
  expect(addressOfPath(atlas, "/a/code")).toEqual({ machineName: "atlas", folderName: "code", subfolderPath: [] });
  expect(addressOfPath(atlas, "/a/code2")).toBeNull();
  expect(addressOfPath(machine("spark", null), "/a/code")).toBeNull();
});

test("recent folders come newest first from every machine, up to the limit, without any no folder holds now", () => {
  const atlas = machine(
    "atlas",
    [{ folderName: "code", path: "/a/code" }],
    [
      { path: "/a/code/apps/web", startedAtMs: 30 },
      { path: "/a/removed", startedAtMs: 25 },
      { path: "/a/code", startedAtMs: 10 },
    ],
  );
  const spark = machine("spark", [{ folderName: "talos", path: "/s/talos" }], [{ path: "/s/talos", startedAtMs: 20 }]);
  expect(buildRecentFolderRows([atlas, spark, machine("new", null)])).toEqual([
    { machineId: "atlas", path: "/a/code/apps/web", address: { machineName: "atlas", folderName: "code", subfolderPath: ["apps", "web"] } },
    { machineId: "spark", path: "/s/talos", address: { machineName: "spark", folderName: "talos", subfolderPath: [] } },
    { machineId: "atlas", path: "/a/code", address: { machineName: "atlas", folderName: "code", subfolderPath: [] } },
  ]);
  const busy = (name: string) => machine(name, [{ folderName: "code", path: "/c" }], Array.from({ length: LIMITS.maxRecentFolders }, (_, index) => ({ path: `/c/${index}`, startedAtMs: index })));
  expect(buildRecentFolderRows([busy("one"), busy("two")])).toHaveLength(LIMITS.maxRecentFolders);
});
