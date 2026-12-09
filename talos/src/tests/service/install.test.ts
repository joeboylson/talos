import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// install.sh's own functions, run in a throwaway folder: nothing here touches ~/.talos.
// Sourced, it stops before setting BUN, so the one given here is used.
const INSTALL_SCRIPT = join(import.meta.dir, "../../../../install.sh");
const scratch = mkdtempSync(join(tmpdir(), "talos-install-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const runInstallFunctions = (script: string, env: Record<string, string> = {}): string => {
  const run = Bun.spawnSync(["sh", "-c", `. "${INSTALL_SCRIPT}" && ${script}`], {
    env: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: scratch, TALOS_HOME: join(scratch, "home"), BUN: process.execPath, TALOS_INSTALL_FUNCTIONS_ONLY: "1", ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  if (run.exitCode !== 0) throw new Error(run.stderr.toString());
  return run.stdout.toString();
};

const appWithRunner = (name: string, helperText: string): string => {
  const app = join(scratch, name);
  mkdirSync(join(app, "talos/src/talos-sessions"), { recursive: true });
  writeFileSync(join(app, "talos/src/talos-sessions/index.ts"), "export const sessions = 1;\n");
  writeFileSync(join(app, "talos/src/session-runner.ts"), 'import { helper } from "./helper";\nconsole.log(helper);\n');
  writeFileSync(join(app, "talos/src/helper.ts"), `export const helper = ${JSON.stringify(helperText)};\n`);
  return app;
};

const hashOf = (app: string): string => runInstallFunctions(`sessions_hash "${app}"`);

test("an update restarts the session runner only when code it loads changed", () => {
  const before = hashOf(appWithRunner("before", "a"));
  expect(hashOf(appWithRunner("same", "a"))).toBe(before);
  expect(hashOf(appWithRunner("changed", "b"))).not.toBe(before);
});

test("the talos command runs with the TALOS_HOME it was installed to, even one with quotes and spaces", () => {
  const home = join(scratch, `it's "my" talos`);
  const fakeBun = join(scratch, "fake-bun");
  writeFileSync(fakeBun, '#!/bin/sh\nprintf "%s" "$TALOS_HOME"\n', { mode: 0o755 });
  const wrapper = join(scratch, "talos");
  runInstallFunctions(`write_wrapper "${wrapper}"`, { TALOS_HOME: home, BUN: fakeBun });
  const ran = Bun.spawnSync([wrapper], { env: { PATH: process.env.PATH ?? "/usr/bin:/bin" }, stdout: "pipe" });
  expect(ran.stdout.toString()).toBe(home);
});
