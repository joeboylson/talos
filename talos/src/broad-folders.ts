// Broad folders: ones likely to hold personal files, downloaded projects or
// other disks. They're never refused; allowing one takes an extra step. This
// list can't catch everything, so the ordinary warning stands on its own.
import { readFile } from "node:fs/promises";
import { subfolderPathWithin } from "talos-shared";

const MOUNT_LIST_WAIT_MS = 2000;
// Folders whose own subfolders are broad: people's homes, disks, and where
// macOS really keeps /tmp and /var.
const BROAD_PARENTS = ["/", "/Users", "/home", "/private", "/Volumes", "/mnt", "/media"];
const BROAD_HOME_FOLDERS = ["Desktop", "Documents", "Downloads", "Library"];
// macOS's own view of its disks, which device numbers can't tell apart from "/".
const SYSTEM_DISKS = "/System/Volumes";

const isInside = (folder: string, path: string): boolean => subfolderPathWithin(folder, path) !== null;

// Both paths are real ones. mountPoints: null means the list couldn't be read,
// so the folder counts as broad.
export const isBroadFolder = (path: string, homeFolder: string, mountPoints: readonly string[] | null): boolean => {
  if (mountPoints === null || path === "/" || isInside(path, homeFolder) || isInside(SYSTEM_DISKS, path)) return true;
  const parent = path.slice(0, path.lastIndexOf("/")) || "/";
  const name = path.slice(path.lastIndexOf("/") + 1);
  const isPersonal = parent === homeFolder && (BROAD_HOME_FOLDERS.includes(name) || name.startsWith("."));
  return BROAD_PARENTS.includes(parent) || isPersonal || mountPoints.some((mountPoint) => isInside(path, mountPoint));
};

// `mount` on macOS prints "/dev/disk4s1 on /Volumes/ssd (apfs, local)". A line
// it can't read makes the whole list unknown.
export const readMacMounts = (output: string): string[] | null => {
  const paths = output.trim().split("\n").map((line) => line.match(/^.* on (\/.*) \([^()]*\)$/)?.[1]);
  return paths.every((path) => path !== undefined) ? paths : null;
};

// Linux lists one mount a line; its fifth word is the path, with spaces and
// the like written as \040.
export const readLinuxMounts = (mountInfo: string): string[] | null => {
  const paths = mountInfo
    .trim()
    .split("\n")
    .map((line) => line.split(" ")[4])
    .map((path) => (path?.startsWith("/") ? Buffer.from(path.replace(/\\([0-7]{3})/g, (_, octal: string) => String.fromCharCode(parseInt(octal, 8))), "latin1").toString() : undefined));
  return paths.every((path) => path !== undefined) ? paths : null;
};

export const readMountPoints = async (): Promise<string[] | null> => {
  if (process.platform === "linux") return readFile("/proc/self/mountinfo", "latin1").then(readLinuxMounts, () => null);
  try {
    const listed = Bun.spawnSync(["/sbin/mount"], { stdout: "pipe", stderr: "ignore", timeout: MOUNT_LIST_WAIT_MS });
    return listed.exitCode === 0 ? readMacMounts(listed.stdout.toString()) : null;
  } catch {
    return null;
  }
};
