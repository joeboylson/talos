import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LoopRun } from "../../../index";
import { runCafeBoard } from "../board";
import { screenText } from "../view";

const runFolder = mkdtempSync(join(tmpdir(), "cafe-board-"));
afterAll(() => rmSync(runFolder, { recursive: true, force: true }));

const outcomesOf = (runs: readonly LoopRun[] = []) => runs.map((run) => (run.outcome === "skipped" ? run.reason : run.outcome));

test("a screen shows the file's first line", () => {
  expect(screenText("\nSoup, 6.00\nbread extra\n")).toBe("Soup, 6.00");
});

test("through a day of changes, each loop keeps to its rules", async () => {
  const said: string[] = [];
  const result = await runCafeBoard(join(import.meta.dir, "..", "data"), runFolder, (line) => said.push(line));
  // An edit at 10:05 kept the start, so six runs end it at 12:00; the restart
  // at 12:10 allows two more.
  expect(outcomesOf(result.histories.window)).toEqual(["ran", "ran", "ran", "ran", "unreadable", "ran", "ran", "ended", "ran", "ran", "ended"]);
  expect(outcomesOf(result.histories.counter)).toEqual(["ran", "ran", "ran", "ran", "ran", "ran", "ran", "unreadable", "ran"]);
  expect(said).toContain("Wed 06-10 09:30  counter: Lunch: leek and potato soup, 6.00");
  expect(said).toContain("Wed 06-10 11:40  counter: unplugged, so its loop is gone");
  expect(result.loopsLeft).toEqual(["window"]);
  expect(result.screens.window).toBe("Lunch: leek and potato soup, 6.00\n");
});
