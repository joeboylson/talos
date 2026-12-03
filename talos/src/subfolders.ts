// Which places sessions may start in, and what's inside them. Being on this
// machine's folder list allows a folder and every real subfolder in it. The page
// names a folder and the subfolders down from it, never a path to use. talos
// checks a place here, and the session runner checks it again at each start.
import { constants } from "node:fs";
import { lstat, open, readdir, realpath } from "node:fs/promises";
import { basename, dirname } from "node:path";
import {
  LIMITS,
  START_PROBLEMS,
  deepestFolderFor,
  isPathShortEnough,
  isSubfolderName,
  isSubfolderPath,
  joinPlacePath,
  subfolderPathWithin,
  type Folder,
  type FolderPlace,
  type ListingProblem,
  type StartProblem,
} from "talos-shared";
import { FOLDERS_FILE, TALOS_FOLDER } from "./constants";
import { createDiskChecks, type RunDiskCheck } from "./disk-checks";
import { readFolders } from "./folders";
import { TALOS_LIMITS } from "./limits";
import type { FolderCheckResult, FolderRefusalCode, RefusalCode } from "./talos-sessions";

type PlaceProblem = Exclude<ListingProblem, "offline" | "not-ready">;
type Place = { folder: Folder; path: string };

// A raw disk error can hold a full path, so only these codes ever leave here.
export const problemOfDiskError = (error: unknown): PlaceProblem => {
  const code = error instanceof Error ? Reflect.get(error, "code") : undefined;
  if (code === "ENOENT" || code === "ENOTDIR") return "missing";
  if (code === "EACCES" || code === "EPERM") return "unreadable";
  if (code === "ELOOP") return "not-allowed";
  return "failed";
};

// The path a place means, going by the folder list alone (nothing on the disk).
export const findPlace = (folders: readonly Folder[], place: FolderPlace): Place | { problem: PlaceProblem } => {
  if (!isSubfolderPath(place.subfolderPath)) return { problem: "invalid" };
  const folder = folders.find(({ folderName }) => folderName === place.folderName);
  if (!folder || folder.path !== place.folderPath) return { problem: "not-allowed" };
  const path = joinPlacePath(folder.path, place.subfolderPath);
  return isPathShortEnough(path) ? { folder, path } : { problem: "invalid" };
};

// The place a path in a named folder is, so a path sent straight to the session
// runner goes through the same checks. The named folder must hold it.
export const placeOfPath = (folders: readonly Folder[], folderName: string, path: string): FolderPlace | null => {
  const folder = folders.find((candidate) => candidate.folderName === folderName);
  const subfolderPath = folder ? subfolderPathWithin(folder.path, path) : null;
  return folder && subfolderPath ? { folderName, folderPath: folder.path, subfolderPath } : null;
};

// On an exFAT or FAT disk, macOS lists a name's accents one way and gives its
// real path another. Both are one folder there, so only the spelling is evened
// out, and only to compare. On Linux they can be two folders.
const spelling = (path: string): string => (process.platform === "darwin" ? path.normalize("NFC") : path);

// A path that's its own real path has no symlink anywhere in it, so nothing
// below (or above) the folder leads somewhere else.
const diskProblemWith = async (path: string, shouldStop: () => boolean): Promise<PlaceProblem | null> => {
  if (spelling(await realpath(path)) !== spelling(path)) return "not-allowed";
  if (shouldStop()) return "slow";
  return (await lstat(path)).isDirectory() ? null : "missing";
};

// Read again after the disk checks, which can take a while: a folder removed
// meanwhile is refused.
const isStillListed = async ({ folder }: Place): Promise<boolean> =>
  (await readFolders()).some(({ folderName, path }) => folderName === folder.folderName && path === folder.path);

export const runDiskCheck: RunDiskCheck = createDiskChecks();

type CheckedPlace = { path: string } | { problem: PlaceProblem };
type PlaceCheck<T> = {
  isAhead?: boolean;
  limitMs?: number;
  work: (path: string, shouldStop: () => boolean) => Promise<T | { problem: PlaceProblem }>;
};

// One at a time for each folder, by its path: a rename doesn't free a stuck
// one's place. Reading the folder list counts toward the check's time too.
// Every error becomes a code here, so there's always an answer.
const runPlaceCheck = async <T extends object>(place: FolderPlace, { isAhead, limitMs, work }: PlaceCheck<T>): Promise<T | { problem: PlaceProblem }> => {
  const checked = await runDiskCheck({ key: place.folderPath, isAhead, limitMs }, async (shouldStop) => {
    try {
      const found = findPlace(await readFolders(), place);
      if ("problem" in found) return found;
      if (shouldStop()) return { problem: "busy" as const };
      const problem = await diskProblemWith(found.path, shouldStop);
      if (problem) return { problem };
      if (shouldStop()) return { problem: "busy" as const };
      const done = await work(found.path, shouldStop);
      return (await isStillListed(found)) ? done : { problem: "not-allowed" as const };
    } catch (error) {
      return { problem: problemOfDiskError(error) };
    }
  });
  return typeof checked === "string" ? { problem: checked } : checked;
};

export const checkPlace = (place: FolderPlace, limitMs?: number): Promise<CheckedPlace> => runPlaceCheck(place, { limitMs, work: async (path) => ({ path }) });

// What a refused start says. None holds a path.
export const REFUSALS: Record<PlaceProblem, { code: FolderRefusalCode; reason: string }> = {
  "not-allowed": { code: "folder-not-allowed", reason: "Sessions aren't allowed in that folder" },
  invalid: { code: "folder-not-allowed", reason: "Sessions aren't allowed in that folder" },
  missing: { code: "folder-missing", reason: "That folder isn't there any more" },
  unreadable: { code: "folder-unreadable", reason: "That folder can't be opened" },
  slow: { code: "folder-slow", reason: "That folder's disk isn't answering" },
  busy: { code: "folder-busy", reason: "Too many folders are being checked; try again soon" },
  failed: { code: "folder-failed", reason: "That folder couldn't be checked" },
};

// The session runner's check: a session may start at this path, in this
// folder. The saved path is found first, since checks go by it, and what's
// left of the one time limit goes to the check itself.
const checkStart = async (folderName: string, path: string): Promise<CheckedPlace> => {
  const startedAtMs = performance.now();
  const folders = await runDiskCheck({ key: FOLDERS_FILE }, () => readFolders().catch((error: unknown) => ({ problem: problemOfDiskError(error) })));
  if (typeof folders === "string") return { problem: folders };
  if ("problem" in folders) return folders;
  const place = placeOfPath(folders, folderName, path);
  return place ? checkPlace(place, TALOS_LIMITS.diskCheckMs - (performance.now() - startedAtMs)) : { problem: "not-allowed" };
};

export const checkSessionFolder = async (folderName: string, path: string): Promise<FolderCheckResult> => {
  const checked = await checkStart(folderName, path);
  return "problem" in checked ? { isAllowed: false, ...REFUSALS[checked.problem] } : { isAllowed: true };
};

// The place a file the page chose is in, if its file access is on. The deepest
// folder decides, so turning it on for one never covers another inside it.
export const filePlaceOf = (folders: readonly Folder[], path: string): FolderPlace | null => {
  const folder = deepestFolderFor(folders, dirname(path));
  return folder?.allowsFiles && isSubfolderName(basename(path)) ? placeOfPath(folders, folder.folderName, dirname(path)) : null;
};

// Opened without following a link at its end, or waiting on a pipe. Then what
// was opened has to be what's at the path, and the path its own real path: a
// folder swapped for a link meanwhile would have opened a file elsewhere.
const readFileAt = async (path: string, shouldStop: () => boolean): Promise<{ text: string } | { problem: PageFileProblem }> => {
  // It holds this machine's key.
  if (subfolderPathWithin(await realpath(TALOS_FOLDER), path)) return { problem: "not-allowed" };
  if (shouldStop()) return { problem: "slow" };
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const opened = await file.stat();
    if (!opened.isFile()) return { problem: "missing" };
    if (opened.size > TALOS_LIMITS.maxPageFileBytes) return { problem: "too-big" };
    if (shouldStop()) return { problem: "slow" };
    // It can grow while it's read, so never more than one byte over the limit.
    const { buffer, bytesRead } = await file.read(Buffer.alloc(TALOS_LIMITS.maxPageFileBytes + 1), 0, TALOS_LIMITS.maxPageFileBytes + 1, 0);
    if (bytesRead > TALOS_LIMITS.maxPageFileBytes) return { problem: "too-big" };
    if (shouldStop()) return { problem: "slow" };
    if (spelling(await realpath(path)) !== spelling(path)) return { problem: "not-allowed" };
    const there = await lstat(path);
    if (there.ino !== opened.ino || there.dev !== opened.dev) return { problem: "not-allowed" };
    const text = buffer.toString("utf8", 0, bytesRead);
    return text.trim() ? { text } : { problem: "empty" };
  } finally {
    await file.close();
  }
};

// A file the page chose for a loop, read now: when it's saved, and again
// before every run. Whether it's allowed is settled before the file is looked
// at, so a refusal never says whether a file exists.
export type PageFileProblem = PlaceProblem | "too-big" | "empty";
export const readPageFile = async (path: string): Promise<{ text: string } | { problem: PageFileProblem }> => {
  const startedAtMs = performance.now();
  const findFilePlace = async () => filePlaceOf(await readFolders(), path);
  const place = await runDiskCheck({ key: FOLDERS_FILE }, () => findFilePlace().catch((error: unknown) => ({ problem: problemOfDiskError(error) })));
  if (typeof place === "string") return { problem: place };
  if (place === null) return { problem: "not-allowed" };
  if ("problem" in place) return place;
  return runPlaceCheck<{ text: string } | { problem: PageFileProblem }>(place, {
    limitMs: TALOS_LIMITS.diskCheckMs - (performance.now() - startedAtMs),
    work: async (_folderPath, shouldStop) => {
      const read = await readFileAt(path, shouldStop);
      // Turned off meanwhile, or another folder now holds it.
      return Bun.deepEquals(await findFilePlace(), place) ? read : { problem: "not-allowed" };
    },
  });
};

// What the page is told. None holds a path.
export const PAGE_FILE_REFUSALS: Record<PageFileProblem, string> = {
  "not-allowed": "That file isn't allowed. It can't be a link, and its folder needs file access, turned on there with: talos folders files <folder> on",
  invalid: "That isn't a file's full path",
  missing: "There's no file there",
  unreadable: "That file can't be opened",
  slow: "That file's disk isn't answering",
  busy: "Too many folders are being checked; try again soon",
  failed: "That file couldn't be checked",
  "too-big": `That file is too big (${TALOS_LIMITS.maxPageFileBytes / 1000} KB at most)`,
  empty: "That file is empty",
};

// The session runner's refusal as the page's fixed code. One that can't come
// from a start is only ever "failed".
export const startProblemOf = (code: RefusalCode): StartProblem => {
  const problem = code.replace(/^folder-/, "");
  return START_PROBLEMS.find((known) => known === problem) ?? "failed";
};

const collator = new Intl.Collator("en", { numeric: true });
// Two different names never compare as equal, so "after this name" means one spot.
const compareNames = (a: string, b: string): number => collator.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);
// Only for matching a search: names themselves are never changed.
const searchable = (text: string): string => text.normalize("NFC").toLowerCase();
// What Bun puts in place of bytes that aren't text, which can't be turned back
// into the real name.
const REPLACEMENT_CHARACTER = "�";

type NameQuery = { search?: string; after?: string };
type ListedNames = { names: string[]; hasMore: boolean };

// The names to show: filtered, sorted, then cut. The whole folder is read first,
// so nothing is missing from the middle.
export const pickNames = (names: readonly string[], folderPath: string, { search, after }: NameQuery): ListedNames => {
  const wanted = search ? searchable(search) : "";
  const matching = names
    .filter((name) => isSubfolderName(name) && !name.includes(REPLACEMENT_CHARACTER) && isPathShortEnough(joinPlacePath(folderPath, [name])))
    .filter((name) => searchable(name).includes(wanted))
    .filter((name) => after === undefined || compareNames(name, after) > 0)
    .toSorted(compareNames);
  return { names: matching.slice(0, LIMITS.maxSubfoldersListed), hasMore: matching.length > LIMITS.maxSubfoldersListed };
};

// One level of real folders. Symlinks are left out, since they're never allowed.
export const listSubfolders = (place: FolderPlace, query: NameQuery = {}, isAhead = false): Promise<ListedNames | { problem: PlaceProblem }> => {
  const work = async (path: string, shouldStop: () => boolean) => {
    const entries = await readdir(path, { withFileTypes: true });
    if (shouldStop()) return { problem: "busy" as const };
    // A folder swapped for a link while it was read would list somewhere else.
    const problem = await diskProblemWith(path, shouldStop);
    if (problem) return { problem };
    // Nothing deeper could be opened, though a session can start here.
    const isDeepest = place.subfolderPath.length >= LIMITS.maxSubfolderDepth;
    return pickNames(entries.filter((entry) => !isDeepest && entry.isDirectory()).map(({ name }) => name), path, query);
  };
  return runPlaceCheck(place, { isAhead, work });
};
