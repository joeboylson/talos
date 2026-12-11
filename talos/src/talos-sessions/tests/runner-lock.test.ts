import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const folder = mkdtempSync(join(tmpdir(), "talos-runner-lock-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

const TAKERS = 8;
const ROUNDS = 5;
const lockModule = new URL("../runner/runner-lock.ts", import.meta.url).pathname;
// Waits for one shared moment, so they all reach the lock together, and stays
// alive past the others' tries, as a runner does.
const TAKER = `import { takeRunnerLock } from ${JSON.stringify(lockModule)};
const [lockFile, atMs] = process.argv.slice(-2);
while (Date.now() < Number(atMs)) {}
console.log(takeRunnerLock(lockFile));
await Bun.sleep(1500);`;

const countWinners = async (lockFile: string): Promise<number> => {
  const atMs = String(Date.now() + 700);
  const takers = Array.from({ length: TAKERS }, () => Bun.spawn([process.execPath, "-e", TAKER, lockFile, atMs], { stdout: "pipe", stderr: "inherit" }));
  const answers = await Promise.all(takers.map(({ stdout }) => new Response(stdout).text()));
  expect(answers.map((answer) => answer.trim()).filter((answer) => answer !== "true" && answer !== "false")).toEqual([]);
  return answers.filter((answer) => answer.trim() === "true").length;
};

const deadPid = (): string => {
  const { pid } = Bun.spawnSync([process.execPath, "-e", ""]);
  return String(pid);
};

test.each([
  ["no lock yet", () => null],
  ["a dead runner's lock", deadPid],
  ["an empty lock", () => ""],
])(
  "of runners started together, one gets the home: %s",
  async (name, lockText) => {
    for (const round of Array.from({ length: ROUNDS }, (_, index) => index)) {
      const lockFile = join(folder, `${name.replaceAll(/\W/g, "-")}-${round}.lock`);
      const text = lockText();
      if (text !== null) writeFileSync(lockFile, text);
      expect(await countWinners(lockFile)).toBe(1);
    }
  },
  60_000,
);

test("a runner's start time is read in any locale (ps's dates are only parsed in English)", () => {
  const read = Bun.spawnSync([process.execPath, "-e", `import { startedAtMsOf } from ${JSON.stringify(lockModule)}; console.log(Date.now() - (startedAtMsOf(process.pid) ?? Number.NaN));`], {
    env: { ...process.env, LC_ALL: "de_DE.UTF-8", LANG: "de_DE.UTF-8" },
  });
  const agoMs = Number(read.stdout.toString().trim());
  expect(agoMs).toBeGreaterThanOrEqual(-1_000);
  expect(agoMs).toBeLessThan(60_000);
});
