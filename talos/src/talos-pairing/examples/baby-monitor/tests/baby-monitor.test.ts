import { expect, test } from "bun:test";
import { runMonitor } from "../monitor";
import { outcomeLine } from "../view";

test("the outcome line", () => {
  expect(outcomeLine({ ok: false, approver: "eve" })).toBe("monitor: not linking with eve; press pair for a new code");
});

test("a code someone else typed is refused at the monitor, and no key is made until the parent's own try", async () => {
  const run = await runMonitor({ deviceName: "nursery", app: "https://app.test", parent: "jun", neighbour: "eve" }, () => {});
  expect(run.outcomes).toEqual([
    { ok: false, approver: "eve" },
    { ok: true, approver: "jun" },
  ]);
  expect(run.keysGiven).toEqual(["nursery-key"]);
});
