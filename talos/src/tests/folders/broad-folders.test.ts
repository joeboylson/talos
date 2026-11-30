import { expect, test } from "bun:test";
import { isBroadFolder, readLinuxMounts, readMacMounts, readMountPoints } from "../../broad-folders";
import { folderWarning } from "../../confirm-folder";
import { quoteForShell, showPath } from "../../show-path";

const HOME = "/Users/joe";
const MOUNTS = ["/", "/System/Volumes/Data", "/Volumes/ssd", "/Users/joe/code/lab/disk"];

test.each([
  ["/"], ["/opt"], ["/Users"], ["/Users/Shared"], ["/Users/ana"], ["/home/ana"], [HOME], ["/private/tmp"], ["/private/var"],
  [`${HOME}/Documents`], [`${HOME}/Downloads`], [`${HOME}/.ssh`], ["/Volumes/ssd"], ["/System/Volumes/Data"], ["/System/Volumes/Data/x/y"],
  [`${HOME}/code`], [`${HOME}/code/lab`],
])("%s is broad", (path) => {
  expect(isBroadFolder(path, HOME, MOUNTS)).toBe(true);
});

test.each([[`${HOME}/code/web`], [`${HOME}/code/laboratory`], [`${HOME}/Documents/taxes`], ["/Volumes/ssd/code"], ["/Volumes/ssd2/code"], [`${HOME}/code/lab/disk/inside`], ["/Users/joe2/code"]])("%s isn't", (path) => {
  expect(isBroadFolder(path, HOME, MOUNTS)).toBe(false);
});

test("any folder is broad when the disks can't be listed", () => {
  expect(isBroadFolder(`${HOME}/code/web`, HOME, null)).toBe(true);
});

test("macOS's mount list is read whole or not at all", () => {
  const output = "/dev/disk3s1s1 on / (apfs, sealed, local)\nmap auto_home on /System/Volumes/Data/home (autofs, automounted)\n/dev/disk4s1 on /Volumes/My on (old) disk (apfs, local)\n";
  expect(readMacMounts(output)).toEqual(["/", "/System/Volumes/Data/home", "/Volumes/My on (old) disk"]);
  expect(readMacMounts(`${output}something else\n`)).toBeNull();
  expect(readMacMounts("")).toBeNull();
});

test("Linux's mount list is read whole, with spaces and accents as they are", () => {
  const line = (path: string) => `36 35 98:0 / ${path} rw,noatime master:1 - ext3 /dev/root rw`;
  expect(readLinuxMounts(`${line("/")}\n${line("/mnt/my\\040disk")}\n${line("/mnt/caf\\303\\251")}\n`)).toEqual(["/", "/mnt/my disk", "/mnt/café"]);
  expect(readLinuxMounts(`${line("/")}\nnonsense`)).toBeNull();
});

test("this machine's own disks can be listed", async () => {
  expect(await readMountPoints()).toContain("/");
});

test("the warning says what's allowed, and adds to it for a broad folder", () => {
  expect(folderWarning("/code", false)).toContain("This doesn't keep them inside this folder");
  expect(folderWarning("/code", false)).not.toContain("broad location");
  expect(folderWarning("/", true)).toContain("broad location");
});

test("hidden characters in a path are shown, and quoting keeps it one word", () => {
  expect(showPath("/a‮b\n\u001b[2J")).toBe("/a\\u{202e}b\\u{a}\\u{1b}[2J");
  expect(showPath("/\u3164\u115f\uffa0\u034f\ufe0f")).toBe("/\\u{3164}\\u{115f}\\u{ffa0}\\u{34f}\\u{fe0f}");
  expect(showPath("/café/日本")).toBe("/café/日本");
  const path = "/joe's $(touch x) `code`";
  expect(Bun.spawnSync(["sh", "-c", `printf %s ${quoteForShell(path)}`]).stdout.toString()).toBe(path);
});
