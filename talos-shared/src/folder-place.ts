// A place to list or start in: a folder, and the subfolders down to it. Every
// side checks a place's form here; only the machine decides about the path.
import { LIMITS } from "./limits";

// folderPath: the folder's full path as the page saw it. Only compared with
// the machine's saved path, so a folder name that has moved to another folder
// is refused. It's never where anything happens. subfolderPath: [] = the folder itself.
export type FolderPlace = { folderName: string; folderPath: string; subfolderPath: string[] };

// Why a place couldn't be listed. Fixed codes: a disk's own errors can hold full paths.
export const LISTING_PROBLEMS = ["offline", "not-ready", "not-allowed", "missing", "unreadable", "slow", "busy", "invalid", "failed"] as const;
export type ListingProblem = (typeof LISTING_PROBLEMS)[number];

// Why a start didn't happen. unknown: it may have, so it's never "try again".
export const START_PROBLEMS = [...LISTING_PROBLEMS, "already-running", "too-many-sessions", "no-claude-code", "unknown"] as const;
export type StartProblem = (typeof START_PROBLEMS)[number];

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/;

// One folder's name, kept exactly as the disk has it: never lowercased or
// normalized, since two spellings can be two folders.
export const isSubfolderName = (name: string): boolean =>
  name.length > 0 &&
  name.length <= LIMITS.maxSubfolderNameLength &&
  name !== "." &&
  name !== ".." &&
  !name.includes("/") &&
  !CONTROL_CHARACTERS.test(name) &&
  name.isWellFormed();

export const isSubfolderPath = (subfolderPath: readonly string[]): boolean =>
  subfolderPath.length <= LIMITS.maxSubfolderDepth && subfolderPath.every(isSubfolderName);

// "/" already ends in its own slash.
export const joinPlacePath = (folderPath: string, subfolderPath: readonly string[]): string =>
  subfolderPath.length === 0 ? folderPath : `${folderPath === "/" ? "" : folderPath}/${subfolderPath.join("/")}`;

const textEncoder = new TextEncoder();
export const isPathShortEnough = (path: string): boolean => textEncoder.encode(path).length <= LIMITS.maxPathLength;

// The names from a folder down to a path inside it ([] for the folder itself),
// or null if it's outside. Whole names are compared, so /code/app never holds /code/app2.
export const subfolderPathWithin = (folderPath: string, path: string): string[] | null => {
  if (path === folderPath) return [];
  const prefix = folderPath === "/" ? "/" : `${folderPath}/`;
  return path.startsWith(prefix) ? path.slice(prefix.length).split("/") : null;
};

// The deepest folder that holds a path, since folders can be inside others.
export const deepestFolderFor = <T extends { path: string }>(folders: readonly T[], path: string): T | null =>
  folders
    .filter((folder) => subfolderPathWithin(folder.path, path) !== null)
    .reduce<T | null>((deepest, folder) => (deepest && deepest.path.length >= folder.path.length ? deepest : folder), null);

// A place's shape and sizes only. Its names are checked by whoever handles
// the message, so a bad one gets an answer instead of silence.
export const readFolderPlace = (value: unknown): FolderPlace | null => {
  if (typeof value !== "object" || value === null) return null;
  const [folderName, folderPath, subfolderPath] = ["folderName", "folderPath", "subfolderPath"].map((field) => Reflect.get(value, field) as unknown);
  const isText = (text: unknown): text is string => typeof text === "string" && text.length <= LIMITS.maxPathLength;
  const isPath = Array.isArray(subfolderPath) && subfolderPath.length <= LIMITS.maxPathLength && subfolderPath.every(isText);
  return isText(folderName) && isText(folderPath) && isPath ? { folderName, folderPath, subfolderPath: subfolderPath as string[] } : null;
};
