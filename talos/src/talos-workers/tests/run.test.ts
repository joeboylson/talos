import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { workerArgs, READ_TOOLS, readWorkerStream, runWorker, type RunWorkerInput } from "../index";

const FAKE = join(import.meta.dir, "fake-claude.sh");
const folder = realpathSync(mkdtempSync(join(tmpdir(), "workers-test-")));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

let runCount = 0;
const fakeRun = (mode: string, extra: Partial<RunWorkerInput> = {}, lines = "") => {
  runCount += 1;
  const out = join(folder, `run-${runCount}`);
  const input: RunWorkerInput = {
    command: FAKE,
    folder,
    message: "Tidy the folder, please.",
    set: READ_TOOLS,
    env: { PATH: process.env.PATH ?? "", FAKE_MODE: mode, FAKE_OUT: out, FAKE_LINES: lines },
    timeoutMs: 20_000,
    ...extra,
  };
  return { out, input, running: runWorker(input) };
};

const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

// A killed process can answer for a moment until it's cleared away (in a container, by its init).
const isGoneSoon = async (pid: number): Promise<boolean> => {
  for (let tries = 0; tries < 20 && isAlive(pid); tries += 1) await Bun.sleep(100);
  return !isAlive(pid);
};

describe("runWorker", () => {
  test("the message arrives on its input, with the worker's arguments, and the output is read like readWorkerStream reads it", async () => {
    const lines = join(import.meta.dir, "fixtures", "turned-down.jsonl");
    const { out, input, running } = fakeRun("print", {}, lines);
    const result = await running;
    expect(readFileSync(`${out}.stdin`, "utf8")).toBe(input.message);
    expect(readFileSync(`${out}.args`, "utf8")).toBe(`${workerArgs(input).join("\n")}\n`);
    const { limitRejected: _limitRejected, ...read } = readWorkerStream(readFileSync(lines, "utf8").split("\n"));
    expect(result).toEqual({ ...read, toolsOffered: ["Read", "Grep", "Glob"], seconds: result.seconds });
  });

  test("a timeout ends its whole process group, even what ignores being asked to stop", async () => {
    const groups: number[] = [];
    const { out, running } = fakeRun("hang", { timeoutMs: 500, onStarted: (group) => groups.push(group) });
    const result = await running;
    expect(result).toMatchObject({ outcome: "stopped", cause: "timeout", reply: "" });
    const child = Number(readFileSync(`${out}.child`, "utf8"));
    expect(groups).toHaveLength(1);
    expect(await isGoneSoon(child)).toBe(true);
    expect(await isGoneSoon(groups[0]!)).toBe(true);
  }, 15_000);

  test("its group is its own: the id given is the process group", async () => {
    let group = 0;
    const { running } = fakeRun("hang", { timeoutMs: 1000, onStarted: (started) => (group = started) });
    await Bun.sleep(300);
    const groupOfIt = Bun.spawnSync(["ps", "-o", "pgid=", "-p", String(group)]).stdout.toString().trim();
    expect(Number(groupOfIt)).toBe(group);
    expect(group).not.toBe(process.pid);
    await running;
  }, 15_000);

  test("an abort stops it as killed", async () => {
    const controller = new AbortController();
    const { out, running } = fakeRun("hang", { signal: controller.signal, onStarted: () => setTimeout(() => controller.abort(), 200) });
    const result = await running;
    expect(result).toMatchObject({ outcome: "stopped", cause: "killed" });
    expect(await isGoneSoon(Number(readFileSync(`${out}.child`, "utf8")))).toBe(true);
  }, 15_000);

  test("one that won't exit after its result is ended, and it still finished", async () => {
    const { running } = fakeRun("result-then-hang");
    const result = await running;
    expect(result).toMatchObject({ outcome: "finished", reply: "done" });
    expect(result.seconds).toBeLessThan(10);
  }, 15_000);

  test("a rejected usage limit stops it at once", async () => {
    const { running } = fakeRun("limit");
    const result = await running;
    expect(result).toMatchObject({ outcome: "stopped", cause: "limit", usage: { five_hour: { percent: 100 } } });
    expect(result.seconds).toBeLessThan(10);
  }, 15_000);

  test("a crash keeps the end of its error output", async () => {
    const result = await fakeRun("crash").running;
    expect(result).toMatchObject({ outcome: "stopped", cause: "crash", errorText: "something broke" });
  });

  test("a line over the size cap is skipped, and the lines around it are read", async () => {
    const result = await fakeRun("long-line").running;
    expect(result).toMatchObject({ outcome: "finished", reply: "before the long line", usage: { seven_day: { percent: 50, resetsAtMs: null } } });
  }, 15_000);

  test("a Claude Code that isn't there is not started", async () => {
    const missing = join(folder, "no-such-claude");
    const result = await runWorker({ command: missing, folder, message: "hi", set: READ_TOOLS, env: {}, timeoutMs: 1000 });
    expect(result).toEqual({ outcome: "not-started", cause: "no-claude", reply: "", turnedDown: [], toolsOffered: ["Read", "Grep", "Glob"], usage: null, seconds: 0 });
    expect(existsSync(missing)).toBe(false);
  });
});
