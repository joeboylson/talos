import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LIMITS, deepestFolderFor, isSubfolderName, joinPlacePath, subfolderPathWithin } from "talos-shared";
import { findPlace, pickNames, placeOfPath, problemOfDiskError } from "../../subfolders";

const CODE = { folderName: "code", path: "/code" };
const ROOT = { folderName: "root", path: "/" };
const placeIn = (folder: { folderName: string; path: string }, ...subfolderPath: string[]) => ({ folderName: folder.folderName, folderPath: folder.path, subfolderPath });

describe("names and paths", () => {
  test.each([["src"], [".git"], ["node_modules"], ["a\\b"], ["%2e%2e"], ["café"], ["café"], ["日".repeat(LIMITS.maxSubfolderNameLength)], ["__proto__"]])("%p is a name", (name) => {
    expect(isSubfolderName(name)).toBe(true);
  });
  test.each([[""], ["."], [".."], ["a/b"], ["a\0b"], ["a\nb"], ["a\u0085b"], ["\ud800"], ["x".repeat(LIMITS.maxSubfolderNameLength + 1)]])("%p isn't", (name) => {
    expect(isSubfolderName(name)).toBe(false);
  });
  test("whole names are compared, and / holds everything", () => {
    expect(subfolderPathWithin("/code/app", "/code/app2")).toBeNull();
    expect(subfolderPathWithin("/code/app", "/code")).toBeNull();
    expect(subfolderPathWithin("/code", "/code/app/web")).toEqual(["app", "web"]);
    expect(subfolderPathWithin("/", "/code")).toEqual(["code"]);
    expect(subfolderPathWithin("/", "/")).toEqual([]);
    expect(joinPlacePath("/", ["code", "app"])).toBe("/code/app");
    expect(joinPlacePath("/", [])).toBe("/");
  });
  test("the deepest folder that holds a path is the one used", () => {
    const apps = { folderName: "apps", path: "/code/apps" };
    expect(deepestFolderFor([ROOT, apps, CODE], "/code/apps/web")).toEqual(apps);
    expect(deepestFolderFor([ROOT, apps, CODE], "/code/apps2")).toEqual(CODE);
    expect(deepestFolderFor([CODE], "/elsewhere")).toBeNull();
  });
});

describe("findPlace", () => {
  test("a place is its folder's path and the names below it", () => {
    expect(findPlace([CODE], placeIn(CODE, "app"))).toEqual({ folder: CODE, path: "/code/app" });
  });
  test("a name that moved to another folder is refused, not followed", () => {
    expect(findPlace([{ folderName: "code", path: "/lab" }], placeIn(CODE))).toEqual({ problem: "not-allowed" });
    expect(findPlace([], placeIn(CODE))).toEqual({ problem: "not-allowed" });
  });
  test("bad names, and paths too long altogether, are invalid", () => {
    expect(findPlace([CODE], placeIn(CODE, ".."))).toEqual({ problem: "invalid" });
    expect(findPlace([CODE], placeIn(CODE, ...Array.from({ length: 30 }, () => "x".repeat(200))))).toEqual({ problem: "invalid" });
  });
  test("a path sent to the runner has to be inside the folder it names", () => {
    expect(placeOfPath([CODE, ROOT], "code", "/code/app")).toEqual(placeIn(CODE, "app"));
    expect(placeOfPath([CODE, ROOT], "code", "/etc")).toBeNull();
    expect(placeOfPath([CODE], "nope", "/code")).toBeNull();
    expect(findPlace([CODE], placeOfPath([CODE], "code", "/code/../etc")!)).toEqual({ problem: "invalid" });
    expect(findPlace([CODE], placeOfPath([CODE], "code", "/code//app")!)).toEqual({ problem: "invalid" });
  });
});

describe("pickNames", () => {
  const numbered = (count: number) => Array.from({ length: count }, (_, index) => `dir${index}`);
  const max = LIMITS.maxSubfoldersListed;
  test("a full list has no more, and one over does", () => {
    expect(pickNames(numbered(max), "/code", {})).toMatchObject({ hasMore: false });
    const over = pickNames(numbered(max + 1).reverse(), "/code", {});
    expect(over.names).toEqual(numbered(max));
    expect(over.hasMore).toBe(true);
  });
  test("the next part starts after the last name shown, even if that folder is gone", () => {
    const all = numbered(max + 3);
    const last = pickNames(all, "/code", {}).names.at(-1)!;
    expect(pickNames(all, "/code", { after: last })).toEqual({ names: all.slice(max), hasMore: false });
    expect(pickNames(all.filter((name) => name !== last), "/code", { after: last }).names).toEqual(all.slice(max));
  });
  test("a search finds names past the first part, as plain text in any case", () => {
    expect(pickNames([...numbered(max + 50), "Zebra"], "/code", { search: "zeb" }).names).toEqual(["Zebra"]);
    expect(pickNames(["a.b", "axb", "(x)", "[x]"], "/code", { search: "a.b" }).names).toEqual(["a.b"]);
    expect(pickNames(["(x)", "[x]"], "/code", { search: "(" }).names).toEqual(["(x)"]);
    expect(pickNames(["café"], "/code", { search: "CAFÉ" }).names).toEqual(["café"]);
  });
  test("names that can't be sent and read back, or opened, are left out", () => {
    expect(pickNames(["ok", "bad\nname", "bad�"], "/code", {}).names).toEqual(["ok"]);
    expect(pickNames(["abc"], `/${"x".repeat(LIMITS.maxPathLength - 4)}`, {}).names).toEqual([]);
  });
  test("two spellings of one name each have their own spot", () => {
    const both = pickNames(["café", "café"], "/code", {}).names;
    expect(both).toHaveLength(2);
    expect(pickNames(both, "/code", { after: both[0] }).names).toEqual([both[1]!]);
  });
});

test("disk errors become codes, never their own text", () => {
  const problemOf = (code: string) => problemOfDiskError(Object.assign(new Error("/secret/path"), { code }));
  expect(["ENOENT", "ENOTDIR", "EACCES", "EPERM", "ELOOP", "EIO"].map(problemOf)).toEqual(["missing", "missing", "unreadable", "unreadable", "not-allowed", "failed"]);
});

// Real folders, each case in a process of its own with its own TALOS_HOME.
describe("on the disk", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "talos-subfolders-")));
  const code = join(root, "code");
  const home = join(root, "talos");
  const src = new URL("../..", import.meta.url).pathname;
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  beforeEach(() => {
    rmSync(code, { recursive: true, force: true });
    ["app/web", ".hidden", "node_modules"].forEach((folder) => mkdirSync(join(code, folder), { recursive: true }));
    mkdirSync(join(root, "outside", "secret"), { recursive: true });
    mkdirSync(home, { recursive: true });
    writeFileSync(join(code, "file.txt"), "");
    symlinkSync(join(code, "app"), join(code, "link-inside"));
    symlinkSync(join(root, "outside"), join(code, "link-outside"));
    writeFileSync(join(home, "folders.json"), JSON.stringify([{ folderName: "code", path: code }]));
  });
  const run = (expression: string): unknown => {
    const script = `import * as s from "./subfolders"; console.log(JSON.stringify(await ${expression})); process.exit(0);`;
    const ran = Bun.spawnSync([process.execPath, "-e", script], { cwd: src, env: { ...process.env, TALOS_HOME: home } });
    if (ran.exitCode !== 0) throw new Error(ran.stderr.toString());
    return JSON.parse(ran.stdout.toString());
  };
  const place = (...subfolderPath: string[]) => JSON.stringify({ folderName: "code", folderPath: code, subfolderPath });
  const start = (path: string, folderName = "code") => run(`s.checkSessionFolder(${JSON.stringify(folderName)}, ${JSON.stringify(path)})`);

  test("a list has every real folder and nothing else", () => {
    expect(run(`s.listSubfolders(${place()})`)).toEqual({ names: [".hidden", "app", "node_modules"], hasMore: false });
    expect(run(`s.listSubfolders(${place("app", "web")})`)).toEqual({ names: [], hasMore: false });
  });

  test("links are refused, even ones that stay inside, and so are files and missing folders", () => {
    expect(run(`s.listSubfolders(${place("link-inside")})`)).toEqual({ problem: "not-allowed" });
    expect(run(`s.listSubfolders(${place("link-outside", "secret")})`)).toEqual({ problem: "not-allowed" });
    expect(run(`s.listSubfolders(${place("file.txt")})`)).toEqual({ problem: "missing" });
    expect(run(`s.listSubfolders(${place("gone")})`)).toEqual({ problem: "missing" });
  });

  test("a start is allowed in the folder and below it, and nowhere else", () => {
    expect(start(code)).toEqual({ isAllowed: true });
    expect(start(join(code, "app", "web"))).toEqual({ isAllowed: true });
    for (const path of [root, join(root, "outside"), `${code}2`, join(code, "link-outside"), `${code}/app/../../outside`]) {
      expect(start(path)).toMatchObject({ isAllowed: false, code: "folder-not-allowed" });
    }
    expect(start(code, "unlisted")).toMatchObject({ isAllowed: false, code: "folder-not-allowed" });
    expect(start(join(code, "gone"))).toMatchObject({ isAllowed: false, code: "folder-missing" });
  });

  test("a saved folder that has become a link is refused", () => {
    rmSync(code, { recursive: true });
    symlinkSync(join(root, "outside"), code);
    expect(start(code)).toMatchObject({ isAllowed: false, code: "folder-not-allowed" });
    expect(run(`s.listSubfolders(${place("secret")})`)).toEqual({ problem: "not-allowed" });
  });

  test("a folder removed or swapped during a check is refused", () => {
    const ran = Bun.spawnSync([process.execPath, "test", "./tests/folders/mid-check.fixture.ts"], { cwd: src, env: { ...process.env, TALOS_HOME: home, MID_CHECK_ROOT: root } });
    expect(ran.stderr.toString()).toContain("3 pass");
    expect(ran.exitCode).toBe(0);
  });

  test("the deepest place allowed can be listed and started in, but shows nothing deeper", () => {
    const deep = Array.from({ length: LIMITS.maxSubfolderDepth }, () => "d");
    mkdirSync(join(code, ...deep, "d"), { recursive: true });
    expect(run(`s.listSubfolders(${place(...deep.slice(1))})`)).toEqual({ names: ["d"], hasMore: false });
    expect(run(`s.listSubfolders(${place(...deep)})`)).toEqual({ names: [], hasMore: false });
    expect(start(join(code, ...deep))).toEqual({ isAllowed: true });
    expect(start(join(code, ...deep, "d"))).toMatchObject({ isAllowed: false });
  });

  test("as many starts at once as there can be sessions are all checked", () => {
    const starts = `Promise.all(Array.from({ length: ${LIMITS.maxSessions} }, () => s.checkSessionFolder("code", ${JSON.stringify(code)})))`;
    expect((run(starts) as { isAllowed: boolean }[]).filter(({ isAllowed }) => isAllowed)).toHaveLength(LIMITS.maxSessions);
  });

  test("no refusal holds a path", () => {
    expect(JSON.stringify(start(join(code, "gone")))).not.toContain(root);
    expect(JSON.stringify(start(join(root, "outside")))).not.toContain(root);
  });

  // Root can read any folder, so this can't be checked where tests run as root.
  test.skipIf(process.getuid?.() === 0)("a folder that can't be opened says so", () => {
    chmodSync(join(code, "app"), 0o000);
    const listed = run(`s.listSubfolders(${place("app")})`);
    chmodSync(join(code, "app"), 0o755);
    expect(listed).toEqual({ problem: "unreadable" });
  });

  test("a folder list that can't be read still gets an answer, without its path", () => {
    writeFileSync(join(home, "folders.json"), "nonsense");
    expect(run(`s.listSubfolders(${place()})`)).toEqual({ problem: "failed" });
  });
});
