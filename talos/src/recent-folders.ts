// The folders sessions last started in, from the page or the terminal. They're
// only a way back: a start in one is checked like any other.
import { LIMITS, deepestFolderFor, parseJsonOrNull, readRecentFolderList, type Folder, type RecentFolder } from "talos-shared";
import { RECENT_FOLDERS_FILE } from "./constants";
import { withFoldersLock } from "./folders-lock";
import { writePrivately } from "./talos-folder";

export const addRecentFolder = (recent: readonly RecentFolder[], added: RecentFolder): RecentFolder[] =>
  [added, ...recent.filter(({ path }) => path !== added.path)].slice(0, LIMITS.maxRecentFolders);

// A path the owner no longer allows isn't sent to the server.
export const allowedRecentFolders = (recent: readonly RecentFolder[], folders: readonly Folder[]): RecentFolder[] =>
  recent.filter(({ path }) => deepestFolderFor(folders, path) !== null);

// A missing or broken file counts as empty, so it never holds up the folder
// list it's sent with.
export const readRecentFolders = async (): Promise<RecentFolder[]> =>
  readRecentFolderList(parseJsonOrNull(await Bun.file(RECENT_FOLDERS_FILE).text().catch(() => "")));

// The talos command and the service can both save at once, so it takes the
// folder list's lock. The session has already started, so a failure is only
// passed to warn.
export const saveRecentFolder = (path: string, warn: (problem: string) => void): Promise<void> =>
  withFoldersLock(async () => {
    const recent = addRecentFolder(await readRecentFolders(), { path, startedAtMs: Date.now() });
    await writePrivately(RECENT_FOLDERS_FILE, JSON.stringify(recent, null, 2));
  }).catch((error: unknown) => warn(`talos: couldn't save the recent folder (${error instanceof Error ? error.message : error})`));
