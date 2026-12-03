import { expect, test } from "bun:test";
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cleanLogLine, followLog } from "../../app/index";

test("nothing in a log reaches the terminal as anything but text", () => {
  expect(cleanLogLine("\u001b[31mred\u001b[0m\tnext")).toBe("red  next");
  const shown = cleanLogLine("a\u0007b\rc‮d\u001bPq");
  expect(shown).not.toMatch(/[\u0000-\u001f\u007f-\u009f‮]/);
  for (const kept of ["a", "b", "c", "d"]) expect(shown).toContain(kept);
});

test("a log shows its lines so far, then each new one, until it's stopped", async () => {
  const folder = mkdtempSync(join(tmpdir(), "talos-log-"));
  const file = join(folder, "talos.log");
  const lines: string[] = [];
  const waitFor = async (line: string) => {
    for (let tries = 0; tries < 100 && !lines.includes(line); tries += 1) await Bun.sleep(50);
    expect(lines).toContain(line);
  };
  writeFileSync(file, "one\ntwo\n");
  const stop = followLog(file, (added) => lines.push(...added));
  await waitFor("two");
  appendFileSync(file, "three\n");
  await waitFor("three");
  stop();
  rmSync(folder, { recursive: true, force: true });
}, 15_000);

test("with no log yet, it says so", () => {
  const lines: string[] = [];
  followLog(join(tmpdir(), "talos-no-such-log"), (added) => lines.push(...added))();
  expect(lines).toEqual(["No log yet"]);
});
