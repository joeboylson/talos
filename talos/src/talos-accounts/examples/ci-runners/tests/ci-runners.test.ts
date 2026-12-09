import { expect, test } from "bun:test";
import { runDay, startProcess, type CiData, type RunnerEvent } from "../runners";
import { dayLines } from "../view";

const data: CiData = await Bun.file(`${import.meta.dir}/../data/ci.json`).json();
const of = (events: RunnerEvent[], runner: string) => events.filter((event) => event.runner === runner && event.type !== "alert").map((event) => "reason" in event && `${event.account} ${event.reason}`);

test("each runner follows its own rules: pinned, moving, and notify only", async () => {
  const events = await runDay(data, startProcess);
  expect(of(events, "release")).toEqual(["org pinned", "org pinned", "org pinned"]);
  expect(of(events, "tests")).toEqual(["team first-with-room", "org moved", "org all-at-limit"]);
  expect(of(events, "docs")).toEqual(["team first-with-room", "team notify-only", "team notify-only"]);
});

test("a started runner really gets its account's login, and only once per account", async () => {
  const events = await runDay(data, startProcess);
  const started = events.filter((event) => event.type === "started");
  expect(started.map((event) => `${event.runner} ${event.account}`)).toEqual(["release org", "tests team", "docs team", "tests org"]);
  expect(started.every((event) => event.isOnIt)).toBe(true);
});

test("a runner started on the wrong login is caught", async () => {
  const events = await runDay(data, async () => "00000000");
  expect(dayLines(events)[0]).toBe("21:00  release  started on org (pinned) but it's on another login");
});

test("each limit is told about once, when it's first reached", async () => {
  const alerts = (await runDay(data, startProcess)).flatMap((event) => (event.type === "alert" ? [`${event.runner} ${event.hit.account} ${event.hit.limit}`] : []));
  expect(alerts).toEqual(["tests team five-hour", "docs team weekly", "tests team weekly", "tests org weekly", "docs org weekly"]);
});

test("no login reaches the lines", async () => {
  expect(dayLines(await runDay(data, startProcess)).join("\n")).not.toContain("dummy-login");
});
