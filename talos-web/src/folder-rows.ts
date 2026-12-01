import { LIMITS, deepestFolderFor, subfolderPathWithin, type MachineSummary } from "talos-shared";
import type { FolderAddress, PlaceTarget } from "@/folder-lists";

export type FolderRow = {
  machineId: string;
  machineName: string;
  folderName: string;
  path: string;
  isMachineConnected: boolean;
  target: PlaceTarget;
};

// Every folder on the person's machines, by machine then folder. An offline
// machine's are the ones it last reported.
export const buildFolderRows = (machines: MachineSummary[]): FolderRow[] =>
  machines
    .flatMap(({ machineId, machineName, isConnected: isMachineConnected, folders }) =>
      (folders ?? []).map(({ folderName, path }) => ({
        machineId,
        machineName,
        folderName,
        path,
        isMachineConnected,
        target: { machineId, place: { folderName, folderPath: path, subfolderPath: [] } },
      })),
    )
    .sort(
      (first, second) =>
        first.machineName.localeCompare(second.machineName) || first.folderName.localeCompare(second.folderName),
    );

// Where a path sits among its own machine's folders: in the deepest one that
// holds it, or null if none does (any more).
export const addressOfPath = ({ machineName, folders }: MachineSummary, path: string): FolderAddress | null => {
  const folder = deepestFolderFor(folders ?? [], path);
  const subfolderPath = folder && subfolderPathWithin(folder.path, path);
  return folder && subfolderPath ? { machineName, folderName: folder.folderName, subfolderPath } : null;
};

export type RecentFolderRow = { machineId: string; path: string; address: FolderAddress };

// The latest from all the machines, newest first. One no folder holds any more
// has no page to open, so it's left out.
export const buildRecentFolderRows = (machines: MachineSummary[]): RecentFolderRow[] =>
  machines
    .flatMap((machine) =>
      (machine.recentFolders ?? []).flatMap(({ path, startedAtMs }) => {
        const address = addressOfPath(machine, path);
        return address ? [{ machineId: machine.machineId, path, address, startedAtMs }] : [];
      }),
    )
    .sort((first, second) => second.startedAtMs - first.startedAtMs)
    .slice(0, LIMITS.maxRecentFolders)
    .map(({ machineId, path, address }) => ({ machineId, path, address }));
