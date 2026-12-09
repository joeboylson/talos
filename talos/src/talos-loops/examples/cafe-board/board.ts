// cafe-board's day: two screens in a café show the specials file, each on its
// own loop. The owner changes the specials, changes a loop while it runs,
// loses the file for a while, unplugs a screen, and restarts a loop that
// reached its limit. All on a pretend clock.
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkLoops, nextRunMs, openLoopStore, ranRunCount, repeatChecks, type Loop, type LoopRun, type Readiness, type RunResult } from "../../index";
import { fakeClock } from "../kit/clock";
import { at, showTime } from "../kit/time";
import { describeRun, screenText } from "./view";

type Job = { file: string };
const readJob = (value: unknown): Job | null =>
  typeof value === "object" && value !== null && "file" in value && typeof value.file === "string" ? { file: value.file } : null;

const DAY = "2026-06-10";
const time = (clockTime: string): number => at(`${DAY}T${clockTime}`);

export type BoardResult = { histories: Record<string, LoopRun[]>; screens: Record<string, string>; loopsLeft: string[] };

export const runCafeBoard = async (dataFolder: string, runFolder: string, say: (line: string) => void): Promise<BoardResult> => {
  rmSync(runFolder, { recursive: true, force: true });
  const screensFolder = join(runFolder, "screens");
  mkdirSync(screensFolder, { recursive: true });
  const specials = join(runFolder, "specials.txt");
  copyFileSync(join(dataFolder, "specials-morning.txt"), specials);

  const { clock, runUntil } = fakeClock(time("07:00"));
  const store = openLoopStore({ folder: join(runFolder, "loops"), readJob });
  const pluggedIn = { window: true, counter: true } as Record<string, boolean>;
  const sayAt = (line: string) => say(`${showTime(clock.now())}  ${line}`);
  const histories: Record<string, LoopRun[]> = {};

  const canRun = (name: string): Readiness => (pluggedIn[name] ? "ready" : "gone");
  const show = async ({ name, job }: Loop<Job>): Promise<RunResult> => {
    if (!existsSync(job.file)) return "unreadable";
    const text = screenText(readFileSync(job.file, "utf8"));
    writeFileSync(join(screensFolder, `${name}.txt`), `${text}\n`);
    sayAt(`${name}: ${text}`);
    return "ran";
  };
  const check = async (lastCheckMs: number, nowMs: number): Promise<void> => {
    const reports = await checkLoops({ store, lastCheckMs, nowMs, canRun, run: show });
    reports.forEach((report) => {
      if ("error" in report) throw report.error;
      if ("isGone" in report) return sayAt(`${report.name}: unplugged, so its loop is gone`);
      report.runs.flatMap((run) => describeRun(run) ?? []).forEach((line) => sayAt(`${report.name}: ${line}`));
    });
  };
  // A history goes with its loop, so it's read while the loop is still kept.
  const keepHistory = async (name: string) => void (histories[name] = await store.readHistory(name));
  const loopOf = async (name: string): Promise<Loop<Job>> => {
    const loop = await store.read(name);
    if (!loop) throw new Error(`there's no ${name} loop`);
    return loop;
  };

  await store.save({ name: "window", job: { file: specials }, schedule: "0 * * * *", limit: { runs: 6 }, startedAtMs: clock.now() });
  await store.save({ name: "counter", job: { file: specials }, schedule: "*/30 7-15 * * *", limit: { untilMs: time("15:00") }, startedAtMs: clock.now() });
  sayAt("window: every hour, 6 times; counter: every half hour until 15:00");
  const checks = repeatChecks({ check, clock });

  await runUntil(time("09:10"));
  copyFileSync(join(dataFolder, "specials-lunch.txt"), specials);
  sayAt("the owner writes the lunch special");

  await runUntil(time("10:05"));
  // An edit keeps the loop's start, so its runs so far still count.
  const window = await loopOf("window");
  await store.save({ ...window, schedule: "0,30 * * * *" });
  sayAt(`window: now every half hour; ${ranRunCount(window, await store.readHistory("window"))} of 6 shown, next ${showTime(nextRunMs({ ...window, schedule: "0,30 * * * *" }, [], clock.now()) ?? 0)}`);

  await runUntil(time("10:40"));
  rmSync(specials);
  sayAt("the specials file is deleted by mistake");
  await runUntil(time("11:10"));
  copyFileSync(join(dataFolder, "specials-lunch.txt"), specials);
  sayAt("the specials file is back");

  await runUntil(time("11:40"));
  await keepHistory("counter");
  pluggedIn.counter = false;
  sayAt("the counter screen is unplugged");

  await runUntil(time("12:10"));
  // A restart counts from now, so the runs before it don't use up the new limit.
  await store.save({ ...(await loopOf("window")), limit: { runs: 2 }, startedAtMs: clock.now() });
  sayAt("window: restarted for 2 more");
  await runUntil(time("13:30"));
  checks.stop();
  await keepHistory("window");

  return { histories, screens: { window: readFileSync(join(screensFolder, "window.txt"), "utf8") }, loopsLeft: await store.names() };
};
