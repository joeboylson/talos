import { expect, test } from "bun:test";
import { addVisit, firstPick, nextPick, parseVisited } from "@/recent-sessions";

const fix = { machineName: "atlas", sessionName: "fix" };
const docs = { machineName: "atlas", sessionName: "docs" };
const web = { machineName: "spark", sessionName: "web" };

test("an opened session goes to the top, once", () => {
  expect(addVisit([fix, docs], docs)).toEqual([docs, fix]);
  expect(addVisit([fix], web)).toEqual([web, fix]);
  expect(addVisit(Array.from({ length: 8 }, (_, index) => ({ machineName: "m", sessionName: `s${index}` })), fix)).toHaveLength(8);
});

test("only a stored list of sessions is read back", () => {
  expect(parseVisited(JSON.stringify([fix, { machineName: 1 }, "x"]))).toEqual([fix]);
  expect(parseVisited("{bad")).toEqual([]);
  expect(parseVisited(null)).toEqual([]);
});

test("the pick starts on the session before the open one, and goes round", () => {
  expect(firstPick([fix, docs, web], fix)).toBe(1);
  expect(firstPick([fix, docs], null)).toBe(0);
  expect(firstPick([fix], fix)).toBe(0);
  expect(nextPick(1, 3)).toBe(2);
  expect(nextPick(2, 3)).toBe(0);
});
