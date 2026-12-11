import { afterAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { factOf, gatherFacts, gitHead, runSetupOnce, stepEnvOf, type RunCommand } from "../../boards/step-commands";

const scratch = await realpath(await mkdtemp(join(tmpdir(), "talos-step-commands-test-")));
afterAll(() => rm(scratch, { recursive: true, force: true }));
const HOME = "/Users/ann";

// A fake runner that counts what it ran and answers from a list.
const counting = (answers: Record<string, { exitCode: number; output: string }>) => {
  const ran: string[] = [];
  const run: RunCommand = async (command) => {
    ran.push(command);
    return answers[command] ?? { exitCode: 0, output: "" };
  };
  return { ran, run };
};

const git = async (folder: string, ...args: string[]) => {
  const child = Bun.spawn(["git", "-c", "user.name=t", "-c", "user.email=t@t", "-c", "core.hooksPath=/dev/null", ...args], { cwd: folder, stdout: "ignore", stderr: "ignore" });
  if ((await child.exited) !== 0) throw new Error(`git ${args.join(" ")} failed`);
};

describe("a fact's output", () => {
  test("names no path on this machine, and says when its command failed", () => {
    expect(factOf({ exitCode: 0, output: "ok in /work/site/src, home /Users/ann\n" }, "/work/site", HOME)).toBe("ok in ./src, home $HOME");
    expect(factOf({ exitCode: 1, output: "1 fail" }, "/work/site", HOME)).toBe("1 fail\n(exit code 1)");
    expect(factOf({ exitCode: 1, output: "x".repeat(10_000) }, "/work/site", HOME).length).toBe(4000);
  });
});

describe("setup", () => {
  test("runs once per task on this machine, and again only if it failed", async () => {
    const folder = join(scratch, "setup");
    await mkdir(folder);
    const { ran, run } = counting({ "make broken": { exitCode: 2, output: "no" } });
    expect(await runSetupOnce("b1", "T1", "make worktree", folder, run)).toEqual({ exitCode: 0, output: "" });
    expect(await runSetupOnce("b1", "T1", "make worktree", folder, run)).toBeNull();
    expect(await runSetupOnce("b1", "T2", "make worktree", folder, run)).not.toBeNull();
    expect((await runSetupOnce("b1", "T3", "make broken", folder, run))?.exitCode).toBe(2);
    expect((await runSetupOnce("b1", "T3", "make broken", folder, run))?.exitCode).toBe(2);
    expect(ran).toEqual(["make worktree", "make worktree", "make broken", "make broken"]);
  });
});

describe("facts", () => {
  test("outside a git repo, each runs every time", async () => {
    const folder = join(scratch, "plain");
    await mkdir(folder);
    expect(await gitHead(folder)).toBeNull();
    const { ran, run } = counting({ "bun test": { exitCode: 0, output: `3 pass in ${folder}` } });
    expect(await gatherFacts({ tests: "bun test", files: "ls" }, folder, HOME, run)).toEqual({ tests: "3 pass in .", files: "" });
    await gatherFacts({ tests: "bun test" }, folder, HOME, run);
    expect(ran).toEqual(["bun test", "ls", "bun test"]);
  });

  test("in a git repo, each is kept by commit and runs again once the commit changes", async () => {
    const folder = join(scratch, "repo");
    await mkdir(folder);
    await git(folder, "init", "-q");
    await git(folder, "commit", "-q", "--allow-empty", "-m", "one");
    expect(await gitHead(folder)).toMatch(/^[0-9a-f]{40}$/);
    const { ran, run } = counting({ "bun test": { exitCode: 0, output: "3 pass" } });
    expect(await gatherFacts({ tests: "bun test" }, folder, HOME, run)).toEqual({ tests: "3 pass" });
    expect(await gatherFacts({ tests: "bun test" }, folder, HOME, run)).toEqual({ tests: "3 pass" });
    expect(ran).toEqual(["bun test"]);
    await git(folder, "commit", "-q", "--allow-empty", "-m", "two");
    await gatherFacts({ tests: "bun test" }, folder, HOME, run);
    expect(ran).toEqual(["bun test", "bun test"]);
  });
});

describe("what a command step is told about its task", () => {
  test("its id, and each reference by an upper-case name", () => {
    expect(stepEnvOf("E3", { email: "inbox/03.txt", "found by": "E1" })).toEqual({ TALOS_TASK: "E3", TALOS_REF_EMAIL: "inbox/03.txt", TALOS_REF_FOUND_BY: "E1" });
  });

  test("a reference can't stand in for the task's id", () => {
    expect(stepEnvOf("E3", { "": "x" }).TALOS_TASK).toBe("E3");
  });
});
