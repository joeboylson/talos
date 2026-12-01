import { basename } from "node:path";
import { LIMITS, parseJsonOrNull, pickUniqueName, readFolderList, toIdentifierName, type Folder } from "talos-shared";
import { FOLDERS_FILE } from "./constants";
import { withFoldersLock } from "./folders-lock";
import { showPath } from "./show-path";
import { writePrivately } from "./talos-folder";

export type FolderChange = { folders: Folder[]; folder: Folder } | { problem: string };

// Adding the same path twice keeps the first entry. A new folder's name
// comes from the folder itself ("/home/joe/My Project" → "my-project"),
// made unique among this machine's folders.
export const addFolder = (folders: Folder[], absolutePath: string): FolderChange => {
  const existingFolder = folders.find((folder) => folder.path === absolutePath);
  if (existingFolder) return { problem: `${showPath(absolutePath)} is already a folder here (${existingFolder.folderName})` };
  if (folders.length >= LIMITS.maxFolders) return { problem: `this machine already has ${LIMITS.maxFolders} folders` };

  const takenNames = folders.map((folder) => folder.folderName);
  const folderName = pickUniqueName(toIdentifierName(basename(absolutePath)), takenNames);
  const folder = { folderName, path: absolutePath };
  return { folders: [...folders, folder], folder };
};

// A folder by its name, or by its full saved path. The path is matched as
// text, never on the disk, so a folder that's gone can still be found.
export const findFolder = (folders: readonly Folder[], nameOrPath: string): Folder | undefined =>
  folders.find(({ folderName }) => folderName === nameOrPath) ?? folders.find(({ path }) => path === nameOrPath);

// Removes exactly the folder that was shown: if its name or path has changed
// since (a rename from the page), nothing is removed.
export const removeFolder = (folders: Folder[], shown: Folder): FolderChange => {
  const folder = folders.find(({ folderName, path }) => folderName === shown.folderName && path === shown.path);
  if (!folder) return { problem: `the folder list changed, so ${showPath(shown.path)} wasn't removed` };
  return { folders: folders.filter((candidate) => candidate !== folder), folder };
};

// Only the name changes; the path stays. The new name is cleaned up and made
// unique among this machine's other folders.
export const renameFolder = (folders: Folder[], folderName: string, typedName: string): FolderChange => {
  const folder = folders.find((candidate) => candidate.folderName === folderName);
  if (!folder) return { problem: `this machine has no folder called ${folderName}` };
  const otherNames = folders.filter((candidate) => candidate !== folder).map((candidate) => candidate.folderName);
  const renamedFolder = { ...folder, folderName: pickUniqueName(toIdentifierName(typedName), otherNames) };
  return { folders: folders.map((candidate) => (candidate === folder ? renamedFolder : candidate)), folder: renamedFolder };
};

// Only the folder that was shown, as with removing one.
export const setFolderFiles = (folders: Folder[], shown: Folder, isOn: boolean): FolderChange => {
  const folder = folders.find(({ folderName, path }) => folderName === shown.folderName && path === shown.path);
  if (!folder) return { problem: `the folder list changed, so nothing changed for ${showPath(shown.path)}` };
  const { allowsFiles: _before, ...rest } = folder;
  const changed: Folder = isOn ? { ...rest, allowsFiles: true } : rest;
  return { folders: folders.map((candidate) => (candidate === folder ? changed : candidate)), folder: changed };
};

// No file yet means no folders. A file talos can't read fails loudly rather
// than quietly dropping the folders in it.
export const readFolders = async (): Promise<Folder[]> => {
  const foldersFile = Bun.file(FOLDERS_FILE);
  if (!(await foldersFile.exists())) return [];
  const folders = readFolderList(parseJsonOrNull(await foldersFile.text()));
  if (!folders) throw new Error(`${FOLDERS_FILE} isn't a folder list; fix or delete it`);
  return folders;
};

// Private and swapped in whole, so a reader never sees half a list.
const saveFolders = (folders: Folder[]): Promise<void> => writePrivately(FOLDERS_FILE, JSON.stringify(folders, null, 2));

// Reads the list, makes one change, and saves it if the change worked. The
// lock is held throughout, so ask a person anything before calling this.
export const changeFolders = (change: (folders: Folder[]) => FolderChange): Promise<FolderChange> =>
  withFoldersLock(async () => {
    const changed = change(await readFolders());
    if (!("problem" in changed)) await saveFolders(changed.folders);
    return changed;
  });
