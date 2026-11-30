// Run by subfolders.test.ts in a process of its own (it changes what reading a
// folder does): the folder list, or the folder itself, changes mid-check.
import { expect, mock, test } from "bun:test";
import * as realDisk from "node:fs/promises";
import { mkdirSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = process.env.MID_CHECK_ROOT!;
const code = join(root, "code");
const foldersFile = join(process.env.TALOS_HOME!, "folders.json");
const disk = { ...realDisk };
let afterRead = () => {};
let realPathOf = (path: string) => path;
void mock.module("node:fs/promises", () => ({
  ...disk,
  realpath: async (path: string) => realPathOf(await disk.realpath(path)),
  lstat: async (path: string) => {
    const info = await disk.lstat(path);
    if (path === code) afterRead();
    return info;
  },
  readdir: async (...args: Parameters<typeof realDisk.readdir>) => {
    const entries = await disk.readdir(...args);
    afterRead();
    return entries;
  },
}));
const { checkSessionFolder, listSubfolders } = await import("../../subfolders");
const place = { folderName: "code", folderPath: code, subfolderPath: [] };
const listCode = () => writeFileSync(foldersFile, JSON.stringify([{ folderName: "code", path: code }]));

test("a folder removed during the checks is refused, for a start and for a list", async () => {
  afterRead = () => writeFileSync(foldersFile, "[]");
  listCode();
  expect(await checkSessionFolder("code", code)).toMatchObject({ isAllowed: false, code: "folder-not-allowed" });
  listCode();
  expect(await listSubfolders(place)).toEqual({ problem: "not-allowed" });
});

test("two spellings of one name match on macOS only, and a link is still refused", async () => {
  afterRead = () => {};
  listCode();
  const accented = join(code, "cafe\u0301");
  mkdirSync(accented);
  symlinkSync(join(code, "app"), join(code, "linke\u0301"));
  // As macOS does on an exFAT disk: listed one way, its real path another.
  realPathOf = (path) => path.normalize("NFC");
  expect(await checkSessionFolder("code", accented)).toMatchObject({ isAllowed: process.platform === "darwin" });
  expect(await checkSessionFolder("code", join(code, "linke\u0301"))).toMatchObject({ isAllowed: false });
  realPathOf = (path) => path;
});

test("a folder swapped for a link while it's read isn't listed", async () => {
  listCode();
  let checks = 0;
  afterRead = () => {
    checks += 1;
    // The first is the check before the read; the second is the read itself.
    if (checks !== 2) return;
    renameSync(code, `${code}-moved`);
    symlinkSync(`${code}-moved`, code);
  };
  expect(await listSubfolders(place)).toEqual({ problem: "not-allowed" });
  expect(checks).toBe(2);
});
