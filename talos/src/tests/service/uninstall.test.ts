import { afterAll, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// uninstall.sh run whole, with HOME and TALOS_HOME in a throwaway folder: the
// real home and ~/.talos are never named. Every refused path resolves inside
// the scratch folder, so even a broken guard only deletes scratch files.
const UNINSTALL_SCRIPT = join(import.meta.dir, "../../../../uninstall.sh");
const scratch = mkdtempSync(join(tmpdir(), "talos-uninstall-"));
const home = join(scratch, "home");
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const runUninstall = (talosHome: string) =>
  Bun.spawnSync(["sh", UNINSTALL_SCRIPT], {
    env: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: home, TALOS_HOME: talosHome },
    stdout: "pipe",
    stderr: "pipe",
  });

beforeEach(() => {
  rmSync(scratch, { recursive: true, force: true });
  // The home folder has an app folder too, so looking like talos's isn't enough.
  mkdirSync(join(home, "app"), { recursive: true });
  mkdirSync(join(home, ".talos"));
  writeFileSync(join(home, ".talos", "talos.env"), "");
  mkdirSync(join(home, "notes"));
});

test.each([`${home}/.`, `${home}//`, `${home}/..`, home, scratch, `${home}/.talos/../..`, `${home}/notes`])("won't remove %p", (talosHome) => {
  const run = runUninstall(talosHome);
  expect(run.exitCode).toBe(1);
  expect(run.stderr.toString()).toContain("won't remove");
  expect([existsSync(join(home, "app")), existsSync(join(home, ".talos", "talos.env")), existsSync(join(home, "notes"))]).toEqual([true, true, true]);
});

test("removes a talos folder inside the home folder", () => {
  const run = runUninstall(join(home, ".talos"));
  expect(run.exitCode).toBe(0);
  expect([existsSync(join(home, ".talos")), existsSync(join(home, "app"))]).toEqual([false, true]);
});

test("a TALOS_HOME that's a link is removed as the link, not what it points to", () => {
  const elsewhere = join(scratch, "elsewhere");
  mkdirSync(elsewhere);
  writeFileSync(join(elsewhere, "talos.env"), "");
  symlinkSync(elsewhere, join(home, ".talos-link"));
  const run = runUninstall(join(home, ".talos-link"));
  expect(run.exitCode).toBe(0);
  expect([existsSync(join(home, ".talos-link")), existsSync(join(elsewhere, "talos.env"))]).toEqual([false, true]);
});

test("a TALOS_HOME that isn't there is nothing to remove", () => {
  expect(runUninstall(join(home, ".talos-never")).exitCode).toBe(0);
});
