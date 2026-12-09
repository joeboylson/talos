import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runKiosk } from "../kiosk";
import { kioskScreen } from "../view";

const folder = mkdtempSync(join(tmpdir(), "kiosk-restart-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

test("the screen line", () => {
  expect(kioskScreen(2, "PAIR-0001")).toBe("[boot 2] staff: enter PAIR-0001 in the collections app");
});

test("after a power cut the kiosk shows the same code, asks for a new one only when it runs out, and forgets it once linked", async () => {
  const run = await runKiosk({ deviceName: "kiosk", museum: "https://museum.test", staff: "malik" }, folder, () => {});
  expect(run.codesShown).toEqual(["PAIR-0001", "PAIR-0001", "PAIR-0002"]);
  expect(run.codesGiven).toEqual(["PAIR-0001", "PAIR-0002"]);
  expect(run.key).toBe("kiosk-key");
  expect(run.isFileLeft).toBe(false);
});
