import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runPhotoBackup } from "../backup";
import { photosToCopy } from "../view";

const runFolder = mkdtempSync(join(tmpdir(), "photo-backup-"));
afterAll(() => rmSync(runFolder, { recursive: true, force: true }));

test("a backup copies what's new or changed", () => {
  expect(photosToCopy({ "a.svg": "1", "b.svg": "2", "c.svg": "3" }, { "a.svg": "1", "b.svg": "old" })).toEqual(["b.svg", "c.svg"]);
});

test("through a slow backup and a shut lid, every photo is backed up and each skip is kept", async () => {
  const said: string[] = [];
  const result = await runPhotoBackup(join(import.meta.dir, "..", "data"), runFolder, (line) => said.push(line));
  expect(result.backedUp).toEqual(["beach.svg", "cabin.svg", "hills.svg", "moon.svg"]);
  const outcomes = result.history.map((run) => (run.outcome === "skipped" ? run.reason : run.outcome));
  expect(outcomes).toEqual(["ran", "busy", "ran", "ran", "ran", "missed", "ran", "ran", "ended"]);
  expect(result.history.find((run) => run.outcome === "skipped" && run.reason === "missed")).toMatchObject({ missedRuns: 8 });
  expect(said).toContain("Tue 06-09 09:30  skipped: the last backup is still copying");
});
