import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runDay, type Day } from "../dispatch";
import { applyToBoard, mergeStops } from "../view";

const day = JSON.parse(readFileSync(join(import.meta.dir, "..", "data", "day.json"), "utf8")) as Day;

test("a stop's newest status replaces its older one, and a finished route leaves the board", () => {
  const stops = mergeStops([{ stop: "a", status: "on the way" }, { stop: "b", status: "on the way" }], [{ stop: "a", status: "delivered" }, { stop: "c", status: "on the way" }]);
  expect(stops).toEqual([
    { stop: "a", status: "delivered" },
    { stop: "b", status: "on the way" },
    { stop: "c", status: "on the way" },
  ]);
  const board = applyToBoard(new Map(), { type: "route", courier: "ana", route: "north", stops });
  expect(applyToBoard(board, { type: "route-done", courier: "ana", route: "north" }).size).toBe(0);
});

test("a late desk sees each route so far, a finished one goes, and no company sees another's", async () => {
  const boards = await runDay(day, () => {});
  expect(Object.fromEntries(boards.swiftDesk)).toEqual({
    "ben/harbour": [
      { stop: "Pier 3", status: "nobody home" },
      { stop: "Dock Rd 9", status: "on the way" },
    ],
  });
  expect(Object.fromEntries(boards.nightDesk)).toEqual(Object.fromEntries(boards.swiftDesk));
  expect([...boards.pedalDesk.keys()]).toEqual(["cy/old-town"]);
}, 10_000);
