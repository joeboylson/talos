import { expect, test } from "bun:test";
import { addressOfPath, buildFolderRows } from "../../folder-rows";

const machine = (machineName: string, folders: { folderName: string; path: string }[] | null) => ({
  machineId: machineName,
  machineName,
  isConnected: folders !== null,
  areFoldersReady: false,
  folders,
  sessions: folders === null ? null : [],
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
