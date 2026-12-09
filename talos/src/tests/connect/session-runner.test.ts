import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connectToSessions } from "../../talos-sessions";

// talos's own session runner, with a stand-in for Claude: whatever reaches its
// socket, it starts sessions only in this machine's folders.
const root = realpathSync(mkdtempSync(join(tmpdir(), "talos-runner-")));
const home = join(root, "home");
const code = join(root, "code");
const outside = join(root, "outside");
const runnerScript = new URL("../../session-runner.ts", import.meta.url).pathname;
const calls = connectToSessions({ home, runnerScript });
afterAll(async () => {
  await calls.stopRunner().catch(() => {});
  rmSync(root, { recursive: true, force: true });
});

test(
  "the real session runner refuses every path outside its folders, starts in a subfolder, and a stopped session's loop goes with it",
  async () => {
    [join(code, "app", "web"), outside].forEach((folder) => mkdirSync(folder, { recursive: true }));
    symlinkSync(outside, join(code, "link"));
    // Already in place, so the runner never looks for Claude Code. If this version
    // is ever out of date, HOME and PATH below hide the real one, and this fails.
    const claude = join(home, "claude-code", "2.1.330");
    mkdirSync(claude, { recursive: true, mode: 0o700 });
    writeFileSync(join(claude, "claude"), "#!/bin/sh\nexec sleep 60\n", { mode: 0o755 });
    writeFileSync(join(home, "folders.json"), JSON.stringify([{ folderName: "code", path: code }]));
    const runner = Bun.spawn([process.execPath, runnerScript, home], { env: { ...process.env, HOME: root, PATH: "/usr/bin:/bin", TALOS_HOME: home }, stdout: "ignore", stderr: "ignore" });
    while (!(await calls.isRunning())) await Bun.sleep(50);

    for (const path of [outside, root, "/", `${code}2`, join(code, "link"), `${code}/../outside`]) {
      expect(await calls.start("nope", "code", path)).toMatchObject({ ok: false, code: "folder-not-allowed" });
    }
    expect(await calls.start("nope", "other", code)).toMatchObject({ ok: false, code: "folder-not-allowed" });
    expect(await calls.sessions()).toEqual([]);

    const web = join(code, "app", "web");
    expect(await calls.start("web", "code", web)).toEqual({ ok: true });
    expect(await calls.sessions()).toMatchObject([{ sessionId: "web", name: "web", folderName: "code", path: web }]);

    // However a session is stopped (the page, the talos command), its loop goes
    // when it ends: well before the loops' own check, which notices it 10 s on.
    const loopFile = join(home, "loops", "web.json");
    mkdirSync(join(home, "loops"), { recursive: true });
    writeFileSync(loopFile, "{}");
    expect(await calls.stop("web")).toEqual({ ok: true });
    const giveUpAtMs = Date.now() + 3000;
    while (existsSync(loopFile) && Date.now() < giveUpAtMs) await Bun.sleep(50);
    expect(existsSync(loopFile)).toBe(false);

    await calls.stopRunner();
    expect(await runner.exited).toBe(0);
  },
  30_000,
);
