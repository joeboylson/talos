import { isIdentifierName } from "./identifiers";
import type { Folder, RecentFolder } from "./messages";
import { LIMITS } from "./limits";


// A folder list, or null if this isn't one. Both sides read folder lists
// from outside (a file, a message), so neither trusts the shape.
export const readFolderList = (value: unknown): Folder[] | null => {
  if (!Array.isArray(value) || value.length > LIMITS.maxFolders) return null;
  const isFolder = (item: unknown): item is Folder =>
    typeof item === "object" &&
    item !== null &&
    isIdentifierName(Reflect.get(item, "folderName")) &&
    typeof Reflect.get(item, "path") === "string" &&
    String(Reflect.get(item, "path")).length <= LIMITS.maxPathLength;
  return value.every(isFolder) ? value.map(({ folderName, path, allowsFiles }) => ({ folderName, path, ...(allowsFiles === true && { allowsFiles }) })) : null;
};

// The recent folders that can be read, newest first. One that can't is left
// out: they're only shortcuts, so it never costs the folder list they come with.
export const readRecentFolderList = (value: unknown): RecentFolder[] => {
  if (!Array.isArray(value)) return [];
  const isRecentFolder = (item: unknown): item is RecentFolder =>
    typeof item === "object" &&
    item !== null &&
    typeof Reflect.get(item, "path") === "string" &&
    String(Reflect.get(item, "path")).length <= LIMITS.maxPathLength &&
    Number.isFinite(Reflect.get(item, "startedAtMs"));
  return value
    .slice(0, LIMITS.maxRecentFolders)
    .filter(isRecentFolder)
    .map(({ path, startedAtMs }) => ({ path, startedAtMs }));
};
