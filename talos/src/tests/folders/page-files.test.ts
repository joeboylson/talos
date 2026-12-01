import { afterAll, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Folder } from "talos-shared";
import { TALOS_LIMITS } from "../../limits";
import { filePlaceOf } from "../../subfolders";

// A file the page chose for a loop, read for real with a scratch TALOS_HOME,
// in its own process. That folder is inside the one with file access on.
const root = realpathSync(mkdtempSync(join(tmpdir(), "talos-page-files-")));
const code = join(root, "code");
const inner = join(code, "inner");
const home = join(code, ".talos");
const outside = join(root, "outside");
const src = new URL("../../", import.meta.url).pathname;
const env = { ...process.env, TALOS_HOME: home };
const saveFolders = (folders: Folder[]) => writeFileSync(join(home, "folders.json"), JSON.stringify(folders));
const run = (script: string): unknown => {
  const ran = Bun.spawnSync([process.execPath, "-e", script], { env, timeout: 15_000 });
  if (ran.exitCode !== 0) throw new Error(ran.stderr.toString());
  return JSON.parse(ran.stdout.toString());
};
const read = (path: string) => run(`import { readPageFile } from ${JSON.stringify(`${src}subfolders.ts`)}; console.log(JSON.stringify(await readPageFile(${JSON.stringify(path)})));`);

beforeEach(() => {
  rmSync(root, { recursive: true, force: true });
  [inner, home, outside, join(code, "docs")].forEach((folder) => mkdirSync(folder, { recursive: true, mode: 0o700 }));
  [join(code, "prompt.md"), join(code, "docs", "deep.md"), join(inner, "prompt.md"), join(outside, "secret")].forEach((file) => writeFileSync(file, "check the build\n"));
  saveFolders([{ folderName: "code", path: code, allowsFiles: true }, { folderName: "inner", path: inner }]);
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("a file anywhere in a folder with file access is read", () => {
  expect(read(join(code, "prompt.md"))).toEqual({ text: "check the build\n" });
  expect(read(join(code, "docs", "deep.md"))).toEqual({ text: "check the build\n" });
}, 20_000);

test("access is off by default, and one folder's never covers another on the list inside it", () => {
  expect(read(join(inner, "prompt.md"))).toEqual({ problem: "not-allowed" });
  saveFolders([{ folderName: "code", path: code }]);
  expect(read(join(code, "prompt.md"))).toEqual({ problem: "not-allowed" });
}, 20_000);

test("a refusal outside never says whether the file exists", () => {
  expect(read(join(outside, "secret"))).toEqual({ problem: "not-allowed" });
  expect(read(join(outside, "missing"))).toEqual({ problem: "not-allowed" });
  expect(read("prompt.md")).toEqual({ problem: "not-allowed" });
  expect(read(`${code}/../outside/secret`)).toEqual({ problem: "invalid" });
}, 30_000);

test("links are refused, at the end or on the way", () => {
  symlinkSync(join(outside, "secret"), join(code, "link.md"));
  symlinkSync(outside, join(code, "linked"));
  expect(read(join(code, "link.md"))).toEqual({ problem: "not-allowed" });
  expect(read(join(code, "linked", "secret"))).toEqual({ problem: "not-allowed" });
}, 20_000);

test("talos's own folder is never read, even inside a folder with file access", () => {
  writeFileSync(join(home, "credentials.json"), "the machine's key");
  expect(read(join(home, "credentials.json"))).toEqual({ problem: "not-allowed" });
}, 20_000);

test("only a plain file with something in it, up to the limit; a pipe isn't waited on", () => {
  writeFileSync(join(code, "empty.md"), " \n");
  writeFileSync(join(code, "big.md"), "x".repeat(TALOS_LIMITS.maxPageFileBytes + 1));
  writeFileSync(join(code, "full.md"), "x".repeat(TALOS_LIMITS.maxPageFileBytes));
  Bun.spawnSync(["mkfifo", join(code, "pipe")]);
  expect(read(join(code, "empty.md"))).toEqual({ problem: "empty" });
  expect(read(join(code, "big.md"))).toEqual({ problem: "too-big" });
  expect(read(join(code, "full.md"))).toEqual({ text: "x".repeat(TALOS_LIMITS.maxPageFileBytes) });
  expect(read(join(code, "pipe"))).toEqual({ problem: "missing" });
  expect(read(join(code, "docs"))).toEqual({ problem: "missing" });
  expect(read(join(code, "gone.md"))).toEqual({ problem: "missing" });
}, 40_000);

// The loop runner's whole check, with a session that takes anything sent to it.
const runLoopOnce = () =>
  run(`
    import { checkLoops } from ${JSON.stringify(`${src}loops/loop-runner.ts`)};
    const sent = [];
    const sessions = { sessions: async () => [{ sessionName: "web", state: "idle" }], send: async (_name, text) => (sent.push(text), { ok: true }) };
    const nowMs = Date.now() + 60_000;
    await checkLoops(sessions, nowMs - 60_000, nowMs, { event() {}, detail() {}, warn() {} });
    console.log(JSON.stringify(sent));`);
const saveLoop = (message: object) => {
  mkdirSync(join(home, "loops"), { recursive: true });
  writeFileSync(join(home, "loops", "web.json"), JSON.stringify({ sessionName: "web", message, schedule: "* * * * *", limit: { runs: 9 }, startedAtMs: 1 }));
};

test("each run checks the page's file again, so turning access off stops it; one chosen on the machine goes on", () => {
  const file = join(code, "prompt.md");
  saveLoop({ file, isFromPage: true });
  expect(runLoopOnce()).toEqual(["check the build\n"]);
  saveFolders([{ folderName: "code", path: code }]);
  expect(runLoopOnce()).toEqual([]);
  saveLoop({ file });
  expect(runLoopOnce()).toEqual(["check the build\n"]);
}, 30_000);

test("a refused file isn't saved as a loop, and the page is told why", () => {
  const change = { action: "start", message: { file: join(outside, "secret") }, schedule: "0 * * * *", limit: { runs: 1 } };
  const result = run(`
    import { changeLoopFromPage, readShownLoops } from ${JSON.stringify(`${src}loops/index.ts`)};
    const problem = await changeLoopFromPage("web", ${JSON.stringify(change)});
    console.log(JSON.stringify([problem, await readShownLoops(Date.now())]));`);
  expect(result).toEqual([expect.stringContaining("talos folders files <folder> on"), {}]);
}, 20_000);

test("the deepest folder decides, and only whole names count", () => {
  const folders: Folder[] = [{ folderName: "a", path: "/a", allowsFiles: true }, { folderName: "b", path: "/a/b" }];
  expect(filePlaceOf(folders, "/a/x.md")).toEqual({ folderName: "a", folderPath: "/a", subfolderPath: [] });
  expect(filePlaceOf(folders, "/a/b/x.md")).toBeNull();
  expect(filePlaceOf(folders, "/ab/x.md")).toBeNull();
  expect(filePlaceOf(folders, "/a")).toBeNull();
});
