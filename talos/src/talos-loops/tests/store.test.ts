import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openLoopStore, type Loop } from "../index";

const root = mkdtempSync(join(tmpdir(), "talos-loops-store-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

type Job = { say: string };
const readJob = (value: unknown): Job | null =>
  typeof value === "object" && value !== null && "say" in value && typeof value.say === "string" ? { say: value.say } : null;
const LOOP: Loop<Job> = { name: "hello", job: { say: "hi" }, schedule: "* * * * *", limit: { runs: 2 }, startedAtMs: 1 };

test("keeps loops and their histories, privately, until removed", async () => {
  const folder = join(root, "kept");
  const writes: string[] = [];
  const store = openLoopStore({ folder, readJob, beforeWrite: async () => void writes.push("write") });
  expect(await store.names()).toEqual([]);
  expect(await store.read("hello")).toBeNull();
  expect(await store.readHistory("hello")).toEqual([]);

  await store.save(LOOP);
  await store.addToHistory("hello", [{ atMs: 2, outcome: "ran" }]);
  await store.addToHistory("hello", [{ atMs: 3, outcome: "skipped", reason: "missed", missedRuns: 2 }]);
  await store.addToHistory("hello", []);
  expect(await store.names()).toEqual(["hello"]);
  expect(await store.read("hello")).toEqual(LOOP);
  expect(await store.readHistory("hello")).toEqual([
    { atMs: 2, outcome: "ran" },
    { atMs: 3, outcome: "skipped", reason: "missed", missedRuns: 2 },
  ]);
  expect(writes).toEqual(["write", "write", "write"]);
  expect(statSync(folder).mode & 0o777).toBe(0o700);
  expect(statSync(join(folder, "hello.json")).mode & 0o777).toBe(0o600);

  await store.remove("hello");
  expect(await store.names()).toEqual([]);
  expect(await store.readHistory("hello")).toEqual([]);
  await store.save(LOOP);
  await store.removeAll();
  expect(await store.names()).toEqual([]);
});

test("a broken file throws, naming it, so a loop doesn't quietly stop", async () => {
  const folder = join(root, "broken");
  const store = openLoopStore({ folder, readJob });
  await store.save(LOOP);
  writeFileSync(join(folder, "bad.json"), JSON.stringify({ ...LOOP, job: { shout: "hi" } }));
  writeFileSync(join(folder, "hello.history.jsonl"), '{"atMs":1,"outcome":"sent"}\n');
  await expect(store.read("bad")).rejects.toThrow(`${join(folder, "bad.json")} isn't a loop`);
  await expect(store.readHistory("hello")).rejects.toThrow("has a line that isn't a run");
});

test("a last line cut off by a crash is dropped, and the next run starts its own line", async () => {
  const folder = join(root, "cut-off");
  const store = openLoopStore({ folder, readJob });
  const historyPath = join(folder, "hello.history.jsonl");
  await store.addToHistory("hello", [{ atMs: 1, outcome: "ran" }]);
  writeFileSync(historyPath, `${readFileSync(historyPath, "utf8")}{"atMs":2,"outc`);
  expect(await store.readHistory("hello")).toEqual([{ atMs: 1, outcome: "ran" }]);

  await store.addToHistory("hello", [{ atMs: 3, outcome: "ran" }]);
  expect(await store.readHistory("hello")).toEqual([
    { atMs: 1, outcome: "ran" },
    { atMs: 3, outcome: "ran" },
  ]);

  writeFileSync(historyPath, `${readFileSync(historyPath, "utf8")}{"atMs":4,"outcome":"ran"}`);
  await store.addToHistory("hello", [{ atMs: 5, outcome: "ran" }]);
  expect((await store.readHistory("hello")).map((run) => run.atMs)).toEqual([1, 3, 4, 5]);
});

test("a broken line in the middle still throws", async () => {
  const folder = join(root, "broken-middle");
  const store = openLoopStore({ folder, readJob });
  await store.addToHistory("hello", [{ atMs: 1, outcome: "ran" }]);
  writeFileSync(join(folder, "hello.history.jsonl"), '{"atMs":1,"outc\n{"atMs":2,"outcome":"ran"}\n');
  await expect(store.readHistory("hello")).rejects.toThrow("has a line that isn't a run");
});

test("a name can't reach out of the folder", async () => {
  const store = openLoopStore({ folder: join(root, "names"), readJob });
  await expect(store.read("../secrets")).rejects.toThrow("can't be a loop's name");
  await expect(store.save({ ...LOOP, name: ".." })).rejects.toThrow("can't be a loop's name");
});
