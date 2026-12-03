// The Folders page as columns, like Finder's: the first column holds the recent
// folders and every top folder; each column after it lists the subfolders of
// the one picked in the column before. Only places inside a folder can be
// listed, so nothing above a top folder is ever shown.
import { deepestFolderFor, joinPlacePath, subfolderPathWithin, type Folder, type MachineSummary } from "talos-shared";
import { findPlaceAt, type FolderAddress, type PlaceTarget } from "@/folder-lists";
import { buildFolderRows, type FolderRow } from "@/folder-rows";

// Strictly shorter, so two folders at one path are both top folders.
const holdsFolder = (outer: Folder, inner: Folder): boolean =>
  outer.path.length < inner.path.length && subfolderPathWithin(outer.path, inner.path) !== null;

// A folder no other folder on its machine holds. A nested one shows where it
// sits in its parent's column instead.
export const isTopFolder = (folders: readonly Folder[], folder: Folder): boolean =>
  !folders.some((other) => holdsFolder(other, folder));

// The first column's folders, by machine then folder.
export const buildTopFolderRows = (machines: MachineSummary[]): FolderRow[] =>
  buildFolderRows(machines).filter(({ machineId, folderName }) => {
    const folders = machines.find((machine) => machine.machineId === machineId)?.folders ?? [];
    return folders.some((folder) => folder.folderName === folderName && isTopFolder(folders, folder));
  });

// The names of the folders added right inside a place: in its column, they
// get the nested folder's mark.
export const addedChildNames = (folders: readonly Folder[], path: string): string[] =>
  folders.flatMap((folder) => {
    const subfolderPath = subfolderPathWithin(path, folder.path);
    return subfolderPath?.length === 1 ? subfolderPath : [];
  });

// The folder added at exactly this path, if any: it can be renamed.
export const folderAtPath = (folders: readonly Folder[], path: string): Folder | null =>
  folders.find((folder) => folder.path === path) ?? null;

// One picked folder: its address under its top folder, where it's listed, and
// its full path.
export type ColumnStep = { address: FolderAddress; target: PlaceTarget; path: string };
// offline: its machine is, and hasn't said what its folders are.
export type FoundColumns = "loading" | "offline" | "none" | { machine: MachineSummary; steps: ColumnStep[] };

// The picked folder in each column, from the top folder down to the address.
// An address that names a nested folder is shown as its chain from the top
// folder that holds it.
export const findColumnSteps = (machines: readonly MachineSummary[] | null, address: FolderAddress | null): FoundColumns => {
  const found = findPlaceAt(machines, address);
  if (typeof found === "string") return found;
  const { machine, target } = found;
  const folders = machine.folders ?? [];
  const path = joinPlacePath(target.place.folderPath, target.place.subfolderPath);
  // The shallowest folder holding the path holds every other one too. findPlaceAt
  // found one, so there's always at least that.
  const topFolder = folders
    .filter((folder) => subfolderPathWithin(folder.path, path) !== null)
    .reduce((shallowest, folder) => (folder.path.length < shallowest.path.length ? folder : shallowest));
  const subfolderPath = subfolderPathWithin(topFolder.path, path) ?? [];
  return {
    machine,
    steps: Array.from({ length: subfolderPath.length + 1 }, (_, depth) => subfolderPath.slice(0, depth)).map((stepPath) => ({
        address: { machineName: machine.machineName, folderName: topFolder.folderName, subfolderPath: stepPath },
        target: { machineId: machine.machineId, place: { folderName: topFolder.folderName, folderPath: topFolder.path, subfolderPath: stepPath } },
      path: joinPlacePath(topFolder.path, stepPath),
    })),
  };
};

// Where a session starts: in the deepest folder that holds the path, as it
// would from that folder's own address, so it keeps that folder's settings.
export const startTargetFor = (machine: MachineSummary, path: string): PlaceTarget | null => {
  const folder = deepestFolderFor(machine.folders ?? [], path);
  const subfolderPath = folder && subfolderPathWithin(folder.path, path);
  return folder && subfolderPath ? { machineId: machine.machineId, place: { folderName: folder.folderName, folderPath: folder.path, subfolderPath } } : null;
};

// A column's names, with its picked one always there: it may be past the part
// that's listed (a link, or picked from a search).
export const namesWithPicked = (names: readonly string[], pickedName: string | null): string[] =>
  pickedName === null || names.includes(pickedName) ? [...names] : [...names, pickedName];

// Which columns are in view: the newest, unless the pager has moved back
// (shiftBack columns). start is the first shown, end the one after the last.
export type ColumnWindow = { start: number; end: number; canGoBack: boolean; canGoForward: boolean };
export const findColumnWindow = (columnCount: number, maxShown: number, shiftBack: number): ColumnWindow => {
  const maxShift = Math.max(0, columnCount - maxShown);
  const shift = Math.min(Math.max(0, shiftBack), maxShift);
  const end = columnCount - shift;
  return { start: Math.max(0, end - maxShown), end, canGoBack: shift < maxShift, canGoForward: shift > 0 };
};
