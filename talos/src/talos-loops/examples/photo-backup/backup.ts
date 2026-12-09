// photo-backup's run: a laptop backs up its photos every 15 minutes, on a
// pretend clock. A backup takes a while, so a run due while one is still
// copying is skipped; later the lid is shut for two hours, and the runs due
// then are counted once on waking.
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { checkLoops, openLoopStore, repeatChecks, type Loop, type LoopRun, type Readiness, type RunResult } from "../../index";
import { fakeClock } from "../kit/clock";
import { at, showTime } from "../kit/time";
import { describeRun, photosToCopy } from "./view";

type Job = { from: string; to: string };
const readJob = (value: unknown): Job | null =>
  typeof value === "object" && value !== null && "from" in value && "to" in value && typeof value.from === "string" && typeof value.to === "string"
    ? { from: value.from, to: value.to }
    : null;

const MINUTE_MS = 60_000;
// Pretend time a photo takes to copy: the first backup outlasts the 15 minutes.
const COPY_MS_PER_PHOTO = 8 * MINUTE_MS;
const START = "2026-06-09T09:00";

const photosIn = (folder: string): Record<string, string> =>
  Object.fromEntries(readdirSync(folder).sort().map((name) => [name, readFileSync(join(folder, name), "utf8")]));

export type BackupResult = { history: LoopRun[]; backedUp: string[] };

export const runPhotoBackup = async (dataFolder: string, runFolder: string, say: (line: string) => void): Promise<BackupResult> => {
  rmSync(runFolder, { recursive: true, force: true });
  const photos = join(runFolder, "photos");
  const backup = join(runFolder, "backup");
  cpSync(join(dataFolder, "camera"), photos, { recursive: true });
  mkdirSync(backup, { recursive: true });

  const { clock, runUntil, sleep } = fakeClock(at(START));
  const store = openLoopStore({ folder: join(runFolder, "loops"), readJob });
  const state = { busyUntilMs: 0 };
  const sayAt = (line: string) => say(`${showTime(clock.now())}  ${line}`);

  await store.save({ name: "photos", job: { from: photos, to: backup }, schedule: "*/15 * * * *", limit: { untilMs: at("2026-06-09T12:45") }, startedAtMs: at(START) });
  sayAt("backing up every 15 minutes until 12:45");

  const canRun = (): Readiness => (clock.now() < state.busyUntilMs ? "busy" : "ready");
  const backUp = async ({ job }: Loop<Job>): Promise<RunResult> => {
    if (!existsSync(job.from)) return "unreadable";
    const toCopy = photosToCopy(photosIn(job.from), photosIn(job.to));
    toCopy.forEach((name) => copyFileSync(join(job.from, name), join(job.to, name)));
    state.busyUntilMs = clock.now() + toCopy.length * COPY_MS_PER_PHOTO;
    sayAt(toCopy.length === 0 ? "backed up: nothing new" : `backing up ${toCopy.join(", ")}`);
    return "ran";
  };
  const check = async (lastCheckMs: number, nowMs: number): Promise<void> => {
    const reports = await checkLoops({ store, lastCheckMs, nowMs, canRun, run: backUp });
    reports.forEach((report) => {
      if ("error" in report) throw report.error;
      if ("runs" in report) report.runs.flatMap((run) => describeRun(run) ?? []).forEach(sayAt);
    });
  };
  const checks = repeatChecks({ check, clock });

  await runUntil(at("2026-06-09T10:05"));
  cpSync(join(dataFolder, "later"), photos, { recursive: true });
  sayAt("a new photo comes off the camera");
  await runUntil(at("2026-06-09T10:20"));
  sayAt("the lid is shut for two hours");
  sleep(120 * MINUTE_MS);
  await runUntil(at("2026-06-09T13:00"));
  checks.stop();

  return { history: await store.readHistory("photos"), backedUp: readdirSync(backup).sort() };
};
