import { describe, expect, test } from "bun:test";
import { dueTimesBetween, parseCron } from "../cron";

// Local times, because schedules run in local time.
const at = (text: string): number => new Date(text).getTime();

describe("parseCron", () => {
  test("reads every form a field takes", () => {
    const cron = parseCron("*/15 9-17 1,15 * 1-5")!;
    expect([...cron.minutes]).toEqual([0, 15, 30, 45]);
    expect([...cron.hours]).toEqual([9, 10, 11, 12, 13, 14, 15, 16, 17]);
    expect([...cron.days]).toEqual([1, 15]);
    expect(cron.months.size).toBe(12);
    expect(cron.isDayOrWeekday).toBe(true);
  });

  test("a start with a step runs to the end of the field; 7 is Sunday", () => {
    expect([...parseCron("50/5 * * * *")!.minutes]).toEqual([50, 55]);
    expect([...parseCron("0 0 * * 7")!.weekdays]).toEqual([0]);
  });

  test("turns down what isn't a schedule", () => {
    ["", "* * * *", "* * * * * *", "60 * * * *", "* 24 * * *", "* * 0 * *", "*/0 * * * *", "5-1 * * * *", "a * * * *", "1- * * * *", "1,,2 * * * *"].forEach((text) =>
      expect(parseCron(text)).toBeNull(),
    );
  });
});

describe("dueTimesBetween", () => {
  test("every time due after the start, up to and including the end", () => {
    const cron = parseCron("*/30 * * * *")!;
    expect(dueTimesBetween(cron, at("2026-11-24T10:00:00"), at("2026-11-24T11:30:00"))).toEqual([at("2026-11-24T10:30:00"), at("2026-11-24T11:00:00"), at("2026-11-24T11:30:00")]);
  });

  test("day and weekday both narrowed: either matches", () => {
    // 2026-11-24 is a Tuesday; the 1st of December is too far.
    const cron = parseCron("0 9 1 * 2")!;
    expect(dueTimesBetween(cron, at("2026-11-23T00:00:00"), at("2026-11-30T00:00:00"))).toEqual([at("2026-11-24T09:00:00")]);
  });

  test("a day field starting with * counts as every day, as cron has it: both must match", () => {
    // 2026-12-05 is a Saturday, and */2 takes the 5th.
    const cron = parseCron("0 9 */2 * 1-5")!;
    expect(dueTimesBetween(cron, at("2026-12-05T00:00:00"), at("2026-12-06T00:00:00"))).toEqual([]);
  });

  test("an end before the start has nothing due", () => {
    expect(dueTimesBetween(parseCron("* * * * *")!, at("2026-11-24T10:00:00"), at("2026-11-24T09:00:00"))).toEqual([]);
  });
});

// Runs in New York time, where 1 a.m. to 2 a.m. on 2026-11-01 happens twice
// (05:00-06:00 and 06:00-07:00 UTC).
const dueInNewYorkClocksBack = (schedule: string): string[] => {
  const code = `
    import { dueTimesBetween, parseCron } from ${JSON.stringify(new URL("../cron.ts", import.meta.url).pathname)};
    const due = dueTimesBetween(parseCron(${JSON.stringify(schedule)}), Date.parse("2026-11-01T04:59:00Z"), Date.parse("2026-11-01T07:00:00Z"));
    console.log(JSON.stringify(due.map((ms) => new Date(ms).toISOString())));`;
  const ran = Bun.spawnSync([process.execPath, "-e", code], { env: { ...process.env, TZ: "America/New_York" } });
  return JSON.parse(ran.stdout.toString());
};

describe("when the clocks go back", () => {
  test("a fixed time is due once", () => {
    expect(dueInNewYorkClocksBack("30 1 * * *")).toEqual(["2026-11-01T05:30:00.000Z"]);
  });

  test("other schedules run in both hours", () => {
    expect(dueInNewYorkClocksBack("0 * * * *")).toEqual(["2026-11-01T05:00:00.000Z", "2026-11-01T06:00:00.000Z", "2026-11-01T07:00:00.000Z"]);
    expect(dueInNewYorkClocksBack("*/15 * * * *")).toHaveLength(9);
    expect(dueInNewYorkClocksBack("0,30 1 * * *")).toEqual(["2026-11-01T05:00:00.000Z", "2026-11-01T05:30:00.000Z", "2026-11-01T06:00:00.000Z", "2026-11-01T06:30:00.000Z"]);
  });
});
