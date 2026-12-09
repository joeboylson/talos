import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { at } from "../../kit/time";
import { planWeek, type Plan } from "../plan";

const plan = JSON.parse(readFileSync(join(import.meta.dir, "..", "data", "plan.json"), "utf8")) as Plan;
const week = planWeek(plan);
const runsOf = (name: string) => week.runs.filter(({ reminder }) => reminder.name === name).map(({ run }) => run);

test("plans that break the rules are turned down, saying why", () => {
  expect(week.refused).toEqual([
    { name: "cram", problem: "a loop can last at most 7 days" },
    { name: "typo", problem: expect.stringContaining("isn't a cron schedule") },
  ]);
});

test("a runs limit ends at its last run; an end time ends once passed", () => {
  expect(runsOf("vocab-quiz").map(({ atMs }) => atMs)).toEqual([
    at("2026-06-08T09:00"), at("2026-06-08T09:45"), at("2026-06-08T10:00"), at("2026-06-08T10:45"), at("2026-06-08T10:45"),
  ]);
  expect(runsOf("vocab-quiz").at(-1)?.outcome).toBe("ended");
  expect(runsOf("flashcards").filter(({ outcome }) => outcome === "ran")).toHaveLength(5);
  expect(runsOf("flashcards").at(-1)).toEqual({ atMs: at("2026-06-12T23:59"), outcome: "ended" });
});

test("a day and a weekday both set: either one is enough", () => {
  expect(runsOf("listening").map(({ atMs }) => atMs)).toEqual([at("2026-06-10T07:30"), at("2026-06-15T07:30")]);
});

test("each reminder's first run is known from the start", () => {
  expect(week.firstRuns).toContainEqual({ name: "mock-exam", atMs: at("2026-06-13T10:00") });
});
