import { expect, test } from "bun:test";
import { addedChildNames, buildTopFolderRows, findColumnSteps, findColumnWindow, folderAtPath, isTopFolder, namesWithPicked, startTargetFor } from "../../folder-columns";

const CODE = { folderName: "code", path: "/a/code" };
const WEB = { folderName: "web", path: "/a/code/apps/web" };
const SRC = { folderName: "src", path: "/a/code/apps/web/src" };
const CODE2 = { folderName: "code2", path: "/a/code2" };
const FOLDERS = [CODE, WEB, SRC, CODE2];

const machine = (folders: { folderName: string; path: string }[] | null, isConnected = true) => ({
  machineId: "m1",
  machineName: "atlas",
  isConnected,
  areFoldersReady: true,
  folders,
  recentFolders: [],
  sessions: [],
  accounts: null,
});

test("a folder is a top folder unless another on its machine holds it", () => {
  expect(FOLDERS.map((folder) => isTopFolder(FOLDERS, folder))).toEqual([true, false, false, true]);
});

test("the first column has each machine's top folders only", () => {
  expect(buildTopFolderRows([machine(FOLDERS)]).map(({ folderName }) => folderName)).toEqual(["code", "code2"]);
});

test("two folders at one path are both top folders", () => {
  const twins = [CODE, { folderName: "also-code", path: CODE.path }];
  expect(twins.every((folder) => isTopFolder(twins, folder))).toBe(true);
});

test("a disk's root holds every other folder", () => {
  const root = { folderName: "disk", path: "/" };
  expect(isTopFolder([root, CODE], CODE)).toBe(false);
  expect(isTopFolder([root, CODE], root)).toBe(true);
});

test("the folder at a path is only the one added there", () => {
  expect(folderAtPath(FOLDERS, "/a/code/apps/web")).toBe(WEB);
  expect(folderAtPath(FOLDERS, "/a/code/apps")).toBeNull();
});

test("only folders added right inside a place get its column's mark", () => {
  expect(addedChildNames(FOLDERS, "/a/code/apps")).toEqual(["web"]);
  expect(addedChildNames(FOLDERS, "/a/code")).toEqual([]);
  expect(addedChildNames(FOLDERS, "/a/code/apps/web")).toEqual(["src"]);
});

test("an address under a top folder is a column per step, from the top folder", () => {
  const found = findColumnSteps([machine(FOLDERS)], { machineName: "atlas", folderName: "code", subfolderPath: ["apps", "web"] });
  if (typeof found === "string") throw new Error(found);
  expect(found.steps.map(({ address }) => address.subfolderPath)).toEqual([[], ["apps"], ["apps", "web"]]);
  expect(found.steps.map(({ path }) => path)).toEqual(["/a/code", "/a/code/apps", "/a/code/apps/web"]);
  expect(found.steps[2]!.target).toEqual({ machineId: "m1", place: { folderName: "code", folderPath: "/a/code", subfolderPath: ["apps", "web"] } });
});

test("an address that names a nested folder is shown as its chain from the top folder", () => {
  const found = findColumnSteps([machine(FOLDERS)], { machineName: "atlas", folderName: "src", subfolderPath: ["lib"] });
  if (typeof found === "string") throw new Error(found);
  expect(found.steps.map(({ address }) => [address.folderName, ...address.subfolderPath].join("/"))).toEqual([
    "code",
    "code/apps",
    "code/apps/web",
    "code/apps/web/src",
    "code/apps/web/src/lib",
  ]);
});

test("a top folder alone is one step, and a top folder that only shares the start of a name isn't a parent", () => {
  const found = findColumnSteps([machine(FOLDERS)], { machineName: "atlas", folderName: "code2", subfolderPath: [] });
  if (typeof found === "string") throw new Error(found);
  expect(found.steps.map(({ address }) => address.folderName)).toEqual(["code2"]);
});

test("addresses that lead nowhere say why", () => {
  const address = { machineName: "atlas", folderName: "code", subfolderPath: [] };
  expect(findColumnSteps(null, address)).toBe("loading");
  expect(findColumnSteps([machine(FOLDERS)], null)).toBe("none");
  expect(findColumnSteps([machine(FOLDERS)], { ...address, folderName: "gone" })).toBe("none");
  expect(findColumnSteps([machine(null, false)], address)).toBe("offline");
  expect(findColumnSteps([machine(null, true)], address)).toBe("loading");
});

test("a session starts in the deepest folder that holds its place", () => {
  expect(startTargetFor(machine(FOLDERS), "/a/code/apps/web/lib")).toEqual({
    machineId: "m1",
    place: { folderName: "web", folderPath: "/a/code/apps/web", subfolderPath: ["lib"] },
  });
  expect(startTargetFor(machine(FOLDERS), "/a/code/apps")?.place.folderName).toBe("code");
  expect(startTargetFor(machine(FOLDERS), "/elsewhere")).toBeNull();
});

test("a column always shows its picked name", () => {
  expect(namesWithPicked(["a", "b"], "b")).toEqual(["a", "b"]);
  expect(namesWithPicked(["a", "b"], "z")).toEqual(["a", "b", "z"]);
  expect(namesWithPicked(["a"], null)).toEqual(["a"]);
});

test("the newest columns are in view, and the pager moves back and forth within the chain", () => {
  expect(findColumnWindow(2, 5, 0)).toEqual({ start: 0, end: 2, canGoBack: false, canGoForward: false });
  expect(findColumnWindow(7, 5, 0)).toEqual({ start: 2, end: 7, canGoBack: true, canGoForward: false });
  expect(findColumnWindow(7, 5, 1)).toEqual({ start: 1, end: 6, canGoBack: true, canGoForward: true });
  expect(findColumnWindow(7, 5, 2)).toEqual({ start: 0, end: 5, canGoBack: false, canGoForward: true });
  // Past either end, it stops there.
  expect(findColumnWindow(7, 5, 9)).toEqual({ start: 0, end: 5, canGoBack: false, canGoForward: true });
  expect(findColumnWindow(4, 3, -1)).toEqual({ start: 1, end: 4, canGoBack: true, canGoForward: false });
});
