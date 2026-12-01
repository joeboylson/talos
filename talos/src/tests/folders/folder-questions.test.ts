import { afterAll, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The folder questions in a real terminal. Nothing may be allowed, or removed,
// by pressing Enter through them.
const root = realpathSync(mkdtempSync(join(tmpdir(), "talos-questions-")));
const home = join(root, "talos");
const code = join(root, "person", "code");
const web = join(code, "web");
const foldersFile = join(home, "folders.json");
const index = new URL("../../index.ts", import.meta.url).pathname;
const saved = () => (existsSync(foldersFile) ? JSON.parse(readFileSync(foldersFile, "utf8")) : []);

const ENTER = "\r";
const DOWN = "\u001b[B";
const CTRL_C = "\u0003";
const KEY_WAIT_MS = 150;
const REACH = "What can a session started here reach?";

// Waits for each text, after the last one, then presses its keys (or does something).
type Step = [waitFor: string, keys: readonly string[], act?: () => void];
const answer = async (args: string[], steps: Step[]): Promise<{ exitCode: number; shown: string }> => {
  let shown = "";
  const child = Bun.spawn([process.execPath, index, ...args], {
    // person is this user's home folder, so it counts as broad.
    env: { ...process.env, HOME: join(root, "person"), TALOS_HOME: home, TALOS_SERVER_URL: "ws://localhost:1", TERM: "xterm" },
    terminal: { cols: 200, rows: 60, data: (_terminal, data) => void (shown += new TextDecoder().decode(data)) },
  });
  try {
    for (const [waitFor, keys, act] of steps) {
      const giveUpAt = Date.now() + 8000;
      while (!shown.includes(waitFor)) {
        if (Date.now() > giveUpAt) throw new Error(`never showed "${waitFor}" in:\n${shown}`);
        await Bun.sleep(20);
      }
      act?.();
      for (const key of keys) {
        await Bun.sleep(KEY_WAIT_MS);
        child.terminal?.write(key);
      }
    }
    return { exitCode: await child.exited, shown };
  } finally {
    child.kill();
    child.terminal?.close();
  }
};

beforeEach(() => {
  rmSync(root, { recursive: true, force: true });
  mkdirSync(web, { recursive: true });
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

const UNDERSTOOD: Step = [REACH, [DOWN, ENTER]];

test.each<[string, Step[]]>([
  ["Enter at the first question", [[REACH, [ENTER]]]],
  ["Ctrl-C", [[REACH, [CTRL_C]]]],
  ["the right answer, then Enter", [UNDERSTOOD, ["No", [ENTER]]]],
])("%s allows nothing", async (_name, steps) => {
  const { exitCode } = await answer(["folders", "add", web], steps);
  expect([exitCode, saved()]).toEqual([1, []]);
}, 20_000);

test("the right answer, then yes, allows it, with the warning first", async () => {
  const { exitCode, shown } = await answer(["folders", "add", web], [UNDERSTOOD, ["No", ["y"]]]);
  expect([exitCode, saved()]).toEqual([0, [{ folderName: "web", path: web }]]);
  expect(shown.indexOf("This doesn't keep them inside this folder")).toBeLessThan(shown.indexOf(REACH));
  expect(shown).not.toContain("broad location");
}, 20_000);

test("a broad folder also takes its exact full path", async () => {
  const person = join(root, "person");
  const typing = (typed: string, after: Step[] = []): Step[] => [UNDERSTOOD, ["Type its full path", [typed, ENTER]], ...after];
  const wrong = await answer(["folders", "add", person], typing(`${person}/`));
  expect([wrong.exitCode, saved()]).toEqual([1, []]);
  expect(wrong.shown).toContain("broad location");
  const right = await answer(["folders", "add", person], typing(person, [["No", ["y"]]]));
  expect([right.exitCode, saved()]).toEqual([0, [{ folderName: "person", path: person }]]);
}, 30_000);

test("a folder swapped for a link while the questions are open isn't saved", async () => {
  const swap = () => {
    renameSync(web, `${web}-moved`);
    symlinkSync(`${web}-moved`, web);
  };
  const { exitCode, shown } = await answer(["folders", "add", web], [UNDERSTOOD, ["No", ["y"], swap]]);
  expect([exitCode, saved()]).toEqual([1, []]);
  expect(shown).toContain("that folder changed");
}, 20_000);

test("removing by name shows the path, and Enter removes nothing", async () => {
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const list = [{ folderName: "web", path: web }];
  writeFileSync(foldersFile, JSON.stringify(list));
  const kept = await answer(["folders", "remove", "web"], [[`Stop allowing web (${web})?`, [ENTER]]]);
  expect([kept.exitCode, saved()]).toEqual([1, list]);
  // Renamed from the page while it asks: the name now means another folder.
  const renamed = [{ folderName: "old", path: web }, { folderName: "web", path: code }];
  const rename = () => writeFileSync(foldersFile, JSON.stringify(renamed));
  const moved = await answer(["folders", "remove", "web"], [["Stop allowing web", ["y"], rename]]);
  expect([moved.exitCode, saved()]).toEqual([1, renamed]);
  writeFileSync(foldersFile, JSON.stringify(list));
  expect((await answer(["folders", "remove", "web"], [["Stop allowing web", ["y"]]])).exitCode).toBe(0);
  expect(saved()).toEqual([]);
}, 40_000);

test("Enter at the file access question leaves it off, and yes turns it on", async () => {
  const list = [{ folderName: "web", path: web }];
  mkdirSync(home, { recursive: true, mode: 0o700 });
  writeFileSync(foldersFile, JSON.stringify(list));
  const question = `Allow the page to use files in ${web}?`;
  // The warning starts with much the same words, so this waits for the answers.
  const kept = await answer(["folders", "files", "web", "on"], [[`${question}`, []], ["No", [ENTER]]]);
  expect([kept.exitCode, saved()]).toEqual([1, list]);
  const allowed = await answer(["folders", "files", "web", "on"], [[`${question}`, []], ["No", ["y"]]]);
  expect([allowed.exitCode, saved()]).toEqual([0, [{ folderName: "web", path: web, allowsFiles: true }]]);
}, 20_000);
