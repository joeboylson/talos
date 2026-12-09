import { afterAll, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sessionsStartedIn } from "../../folder-commands";

// The real talos command with its own TALOS_HOME, and no terminal.
const root = realpathSync(mkdtempSync(join(tmpdir(), "talos-folder-commands-")));
const home = join(root, "talos");
const web = join(root, "code", "web");
const foldersFile = join(home, "folders.json");
const src = new URL("../../", import.meta.url).pathname;
const env = { ...process.env, TALOS_HOME: home, TALOS_SERVER_URL: "ws://localhost:1" };
const talos = (...args: string[]) => {
  const ran = Bun.spawnSync([process.execPath, `${src}index.ts`, ...args], { env, stdin: "ignore" });
  return { exitCode: ran.exitCode, stdout: ran.stdout.toString(), stderr: ran.stderr.toString() };
};
const saved = () => (existsSync(foldersFile) ? JSON.parse(readFileSync(foldersFile, "utf8")) : []);

beforeEach(() => {
  rmSync(home, { recursive: true, force: true });
  mkdirSync(web, { recursive: true });
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("without a terminal nothing is allowed, and the error never names the flag that would", () => {
  const { exitCode, stdout, stderr } = talos("folders", "add", web);
  expect([exitCode, stdout, saved()]).toEqual([1, "", []]);
  expect(stderr).toContain(`ask a person to run this in a terminal: talos folders add '${web}'`);
  expect(stderr).not.toContain("--confirm-path");
});

test("--confirm-path allows exactly the real path, still with the warning on stderr", () => {
  const link = join(root, "link");
  rmSync(link, { force: true });
  symlinkSync(web, link);
  const wrong = talos("folders", "add", link, "--confirm-path", link);
  expect([wrong.exitCode, saved()]).toEqual([1, []]);
  expect(wrong.stderr).not.toContain("--confirm-path");

  const { exitCode, stdout, stderr } = talos("folders", "add", link, "--confirm-path", web);
  expect(exitCode).toBe(0);
  expect(stdout).toBe("added web\n");
  expect(stderr).toContain("This doesn't keep them inside this folder");
  expect(saved()).toEqual([{ folderName: "web", path: web }]);
  expect(talos("folders", "add", web).stderr).toContain("already a folder here");
});

test("a folder is removed by its full path, even once it's gone; by name it needs a terminal", () => {
  talos("folders", "add", join(root, "code"), "--confirm-path", join(root, "code"));
  talos("folders", "add", web, "--confirm-path", web);
  const named = talos("folders", "remove", "web");
  expect([named.exitCode, saved().length]).toEqual([1, 2]);
  expect(named.stderr).toContain(`talos folders remove '${web}'`);

  rmSync(web, { recursive: true });
  const { exitCode, stdout, stderr } = talos("folders", "remove", web);
  expect([exitCode, stdout]).toEqual([0, `removed web (${web})\n`]);
  expect(stderr).toContain("because code");
  expect(stderr).toContain("couldn't check for sessions");
  expect(saved()).toEqual([{ folderName: "code", path: join(root, "code") }]);
});

test("sessions left running are those that started in the folder or below it, not beside it", () => {
  const session = (sessionId: string, path: string) => ({ sessionId, name: sessionId, folderName: "x", path, state: "idle" as const, asks: {}, openOutputs: [] });
  expect(sessionsStartedIn("/code/app", [session("a", "/code/app"), session("b", "/code/app/web"), session("c", "/code/app2"), session("d", "/code")])).toEqual(["a", "b"]);
});

const changeIn = (code: string) =>
  Bun.spawn([process.execPath, "-e", `import * as l from "./folders-lock"; ${code}`], { cwd: src, env, stdout: "pipe", stderr: "pipe" });

// The old lock was taken over after 10 seconds, which brought removed folders back.
test(
  "a frozen change keeps the lock however long it's frozen, and one that's killed lets go",
  async () => {
    mkdirSync(home, { recursive: true, mode: 0o700 });
    writeFileSync(foldersFile, JSON.stringify([{ folderName: "web", path: web }]));
    // What an older talos that died mid-change leaves behind.
    writeFileSync(`${foldersFile}.lock`, "12345");
    const holding = () => changeIn(`await l.withFoldersLock(async () => { console.log("held"); await Bun.sleep(600_000); });`);
    const untilHeld = async (child: ReturnType<typeof changeIn>) => void (await child.stdout.getReader().read());

    const frozen = holding();
    try {
      await untilHeld(frozen);
      frozen.kill("SIGSTOP");
      await Bun.sleep(10_500);
      const refused = talos("folders", "remove", web);
      expect(refused.exitCode).toBe(1);
      expect(refused.stderr).toContain("another change to the folders is still running");
      expect(saved()).toHaveLength(1);
    } finally {
      // Frozen, it would never end by itself.
      frozen.kill("SIGKILL");
    }
    await frozen.exited;
    expect(talos("folders", "remove", web).exitCode).toBe(0);
    expect(saved()).toEqual([]);
  },
  40_000,
);

// Two renames from the page can overlap in talos connect. On Linux, opening
// the lock file any other way let go of the first one's lock.
test(
  "a second change in one process doesn't let another process in before the first is done",
  async () => {
    mkdirSync(home, { recursive: true, mode: 0o700 });
    writeFileSync(foldersFile, JSON.stringify([{ folderName: "web", path: web }]));
    const overlapping = changeIn(`
      import { readFileSync, writeFileSync } from "node:fs";
      const file = ${JSON.stringify(foldersFile)};
      const first = l.withFoldersLock(async () => {
        const before = readFileSync(file, "utf8");
        console.log("held");
        await Bun.sleep(1500);
        writeFileSync(file, before);
      });
      await Bun.sleep(100);
      await Promise.all([first, l.withFoldersLock(async () => {})]);
    `);
    await overlapping.stdout.getReader().read();
    await Bun.sleep(300);
    expect(talos("folders", "remove", web).exitCode).toBe(0);
    expect(await overlapping.exited).toBe(0);
    expect(saved()).toEqual([]);
  },
  20_000,
);

test(
  "a session runner that never answers doesn't hang a removal",
  async () => {
    mkdirSync(home, { recursive: true, mode: 0o700 });
    writeFileSync(foldersFile, JSON.stringify([{ folderName: "web", path: web }]));
    const silent = Bun.serve({ unix: join(home, "runner.sock"), idleTimeout: 0, fetch: () => new Promise<Response>(() => {}) } as never);
    const removing = Bun.spawn([process.execPath, `${src}index.ts`, "folders", "remove", web], { env, stdout: "ignore", stderr: "pipe" });
    expect(await Promise.race([removing.exited, Bun.sleep(10_000).then(() => "hung")])).toBe(0);
    expect(await new Response(removing.stderr).text()).toContain("couldn't check for sessions");
    removing.kill();
    await silent.stop(true);
  },
  20_000,
);

test("a folder's name can't send codes to the terminal", () => {
  const evil = join(root, "evil\u001b[2Jname");
  mkdirSync(evil, { recursive: true });
  expect(talos("folders", "add", evil, "--confirm-path", evil).stderr).not.toContain("\u001b[2J");
  expect(talos("folders", "add", evil).stderr).toContain("evil\\u{1b}[2Jname is already a folder here");
});

test("once a change is saved it's never reported as failed, even with no server address or an unreadable key", () => {
  const { TALOS_SERVER_URL: _unset, ...noServer } = env;
  const run = (runEnv: Record<string, string | undefined>, ...args: string[]) => {
    // Run from its own folder, so no .env gives it an address.
    const ran = Bun.spawnSync([process.execPath, `${src}index.ts`, ...args], { env: runEnv, cwd: root, stdin: "ignore" });
    return [ran.exitCode, ran.stdout.toString()];
  };
  expect(run(noServer, "folders", "add", web, "--confirm-path", web)).toEqual([0, "added web\n"]);
  expect(run(noServer, "folders", "remove", web)).toEqual([0, `removed web (${web})\n`]);
  // Talos closes the key file's permissions before reading it, which fails on
  // one it doesn't own. Never as root, who could change that file.
  if (process.getuid?.() === 0) return;
  symlinkSync("/etc/hosts", join(home, "credentials.json"));
  expect(run(env, "folders", "add", web, "--confirm-path", web)).toEqual([0, "added web\n"]);
});

test("a session list with some left out is never taken to mean none are running", async () => {
  mkdirSync(home, { recursive: true, mode: 0o700 });
  writeFileSync(foldersFile, JSON.stringify([{ folderName: "web", path: web }]));
  // An older session runner's, with no path.
  const older = [{ sessionId: "fix", name: "fix", folderName: "web", state: "working", asks: {}, openOutputs: [] }];
  const runner = Bun.serve({ unix: join(home, "runner.sock"), fetch: () => Response.json(older) });
  const removing = Bun.spawn([process.execPath, `${src}index.ts`, "folders", "remove", web], { env, stdout: "ignore", stderr: "pipe" });
  const said = await new Response(removing.stderr).text();
  await runner.stop(true);
  expect(said).toContain("couldn't check for sessions");
  expect(said).not.toContain("no sessions");
});

test("file access is off until it's turned on with the exact path, and a rename keeps it", () => {
  talos("folders", "add", web, "--confirm-path", web);
  const asked = talos("folders", "files", "web", "on");
  expect([asked.exitCode, saved()]).toEqual([1, [{ folderName: "web", path: web }]]);
  expect(asked.stderr).toContain("ask a person to run this in a terminal");
  expect(asked.stderr).not.toContain("--confirm-path");
  expect(talos("folders", "files", "web", "on", "--confirm-path", join(root, "code")).exitCode).toBe(1);
  expect(saved()).toEqual([{ folderName: "web", path: web }]);

  const turnedOn = talos("folders", "files", "web", "on", "--confirm-path", web);
  expect([turnedOn.exitCode, saved()]).toEqual([0, [{ folderName: "web", path: web, allowsFiles: true }]]);
  expect(turnedOn.stderr).toContain("including passwords and keys");
  talos("folders", "rename", "web", "site");
  expect(saved()).toEqual([{ folderName: "site", path: web, allowsFiles: true }]);
  expect(talos("folders").stdout).toContain("site\ton\t");

  expect(talos("folders", "files", "site", "off").exitCode).toBe(0);
  expect(saved()).toEqual([{ folderName: "site", path: web }]);
});
