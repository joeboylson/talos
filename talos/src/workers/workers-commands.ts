// The workers commands: start one, list those running or ended, stop one.
// Every one sweeps first, so a leftover worker never holds a slot.
import { homedir } from "node:os";
import { ENV_KEYS, isIdentifierName, toIdentifierName, LIMITS } from "talos-shared";
import { accountForWorker, noteWorkerUsage, type WorkerAccount } from "../accounts";
import { askText, isPersonThere, say, tell } from "../ask";
import { EXIT_CODES, cliError, formatTable, usageError, type Flags } from "../cli";
import type { WorkersCommand } from "../commands";
import { TALOS_FOLDER } from "../constants";
import { realFolderPath, resolveFolderPath } from "../folder-commands";
import { readFolders } from "../folders";
import { chooseStartPlace } from "../session-commands";
import { showPath } from "../show-path";
import { checkSessionFolder } from "../subfolders";
import { runWorker, type WorkerResult, type RunWorkerInput } from "../talos-workers";
import { buildSessionEnv, findPinnedClaudeCode } from "../talos-sessions";
import {
  DEADLINE_GRACE_MS,
  DEFAULT_TIMEOUT_MS,
  EFFORT_LEVELS,
  FULL_MODEL_ID,
  MAX_TIMEOUT_MS,
  MODEL_ALIASES,
  NAME_SUFFIX_LENGTH,
  PERMISSION_SETS,
  STOP_CHECK_EVERY_MS,
  STOP_WAIT_MS,
  type PermissionSet,
} from "./constants";
import { appendEnded, readEnded, type NotStartedCause } from "./history";
import { endedLine, reportJson, summaryLine, type WorkerReport } from "./report";
import { killWorkerGroup, runningWorkers, sweepWorkers, takeSlot, type FromSession } from "./slots";

// Passed in, so tests never run Claude Code.
export type WorkersDeps = {
  runWorker: (input: RunWorkerInput) => Promise<WorkerResult>;
  findClaudeCode: () => string | null;
  readStdin: () => Promise<string>;
};
export const REAL_WORKER_DEPS: WorkersDeps = { runWorker, findClaudeCode: () => findPinnedClaudeCode(TALOS_FOLDER), readStdin: () => Bun.stdin.text() };

// Ending signals stop the worker (and its Claude Code) rather than leave it running.
const STOP_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
const SECONDS_PER = { s: 1000, m: 60_000, h: 3_600_000 } as const;
const NAME_LETTERS = "abcdefghijklmnopqrstuvwxyz0123456789";

const EDIT_WARNING = (path: string): string =>
  [
    `Let a worker edit files in ${showPath(path)}?`,
    "",
    "It changes files there without asking. It can leave files that run later,",
    "like CLAUDE.md, package.json scripts, tests or build files. Check its",
    "changes before you run anything there. If it's stopped, it may leave",
    "changes half-done.",
    "",
  ].join("\n");

export const readPermissionSet = (typed: string | undefined): PermissionSet => {
  if (typed === undefined) return "read";
  if (typed === "read" || typed === "edit") return typed;
  throw usageError(`--can is read or edit, not ${typed}`, "talos help workers");
};

// "30m", "90s", "2h"; at most MAX_TIMEOUT_MS.
export const readTimeout = (typed: string | undefined): number => {
  if (typed === undefined) return DEFAULT_TIMEOUT_MS;
  const match = /^(\d+)([smh])$/.exec(typed);
  const timeoutMs = match ? Number(match[1]) * SECONDS_PER[match[2] as keyof typeof SECONDS_PER] : 0;
  if (timeoutMs <= 0) throw usageError(`--timeout is a number and s, m or h (like 30m), not ${typed}`, "talos help workers");
  if (timeoutMs > MAX_TIMEOUT_MS) throw usageError("--timeout is 2h at most", "talos help workers");
  return timeoutMs;
};

// Not given: Claude Code's own default.
export const readModel = (typed: string | undefined): string | undefined => {
  const isAllowed = typed === undefined || (MODEL_ALIASES as readonly string[]).includes(typed) || FULL_MODEL_ID.test(typed);
  if (!isAllowed) throw usageError(`--model is ${MODEL_ALIASES.join(", ")} or a full model id (like claude-sonnet-5-5), not ${typed}`, "talos help workers");
  return typed;
};

export const readEffort = (typed: string | undefined): string | undefined => {
  const isAllowed = typed === undefined || (EFFORT_LEVELS as readonly string[]).includes(typed);
  if (!isAllowed) throw usageError(`--effort is ${EFFORT_LEVELS.join(", ")}, not ${typed}`, "talos help workers");
  return typed;
};

// <folder>-<4 letters or digits>.
export const defaultWorkerName = (folderName: string, random: () => number = Math.random): string => {
  const suffix = Array.from({ length: NAME_SUFFIX_LENGTH }, () => NAME_LETTERS[Math.floor(random() * NAME_LETTERS.length)]).join("");
  const base = toIdentifierName(folderName).slice(0, LIMITS.maxIdentifierLength - NAME_SUFFIX_LENGTH - 1).replace(/-+$/, "");
  return `${base}-${suffix}`;
};

// The caller's Claude Code conversation, read before buildSessionEnv drops it,
// and a talos session id it gave. Bookkeeping only: neither grants anything.
export const fromSessionOf = (env: Record<string, string | undefined>, talosSession: string | undefined): FromSession | undefined => {
  const claude = env.CLAUDE_CODE_SESSION_ID;
  return claude || talosSession ? { ...(claude && { claude }), ...(talosSession && { talos: talosSession }) } : undefined;
};

const readMessage = async (typed: string | null, deps: WorkersDeps): Promise<string> => {
  if (typed !== null) return typed.trim();
  if (process.stdin.isTTY) throw usageError("there's no message for the worker", 'talos workers start <folder> "<message>"');
  return (await deps.readStdin()).trim();
};

// Retyping the folder's full path, or giving it with --confirm-edit, is a
// deliberate step so the caller means that folder. It doesn't prove a person
// was there: a script or a Claude session can pass the flag too.
export const confirmEdit = async (path: string, confirmedPath: string | undefined): Promise<void> => {
  if (confirmedPath === undefined && !isPersonThere()) throw cliError("a worker that edits needs the folder's exact real path, typed in a terminal or given with --confirm-edit; nothing was started", "talos help workers");
  tell(EDIT_WARNING(path));
  if (confirmedPath !== undefined) {
    if (confirmedPath !== path) throw cliError("the path given isn't the folder's exact real path; nothing was started");
    return;
  }
  const typed = await askText(`Type its full path: ${showPath(path)}`, "", () => null, process.stderr);
  if (typed !== path) throw cliError("that isn't its full path; nothing was started");
};

export type Place = { folderName: string; path: string };
// The folder (or subfolder of one) on this machine's list, checked as a
// session's start is. Never offers to add one.
export const findWorkerPlace = async (typed: string): Promise<Place | { problem: string }> => {
  const realPath = await realFolderPath(resolveFolderPath(typed, process.cwd(), homedir()));
  const chosen = chooseStartPlace(typed, await readFolders(), realPath);
  if (!("folder" in chosen)) return { problem: `${showPath(chosen.pathToAdd)} isn't in a folder this machine allows` };
  const checked = await checkSessionFolder(chosen.folder.folderName, chosen.path);
  return checked.isAllowed ? { folderName: chosen.folder.folderName, path: chosen.path } : { problem: checked.reason };
};

const toEnv = (env: Record<string, string | undefined>): Record<string, string> =>
  Object.fromEntries(Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined));

export type Report = { report: WorkerReport; startedAtMs: number; note?: string };

// Saves the run in the ended list. A failed save is only reported, since the
// run already happened.
export const recordEnded = async ({ report, startedAtMs }: Report): Promise<void> => {
  await appendEnded(endedLine(report, startedAtMs, Date.now())).catch((error: unknown) => tell(`talos: couldn't add it to the ended workers (${error})`));
};

// Prints the report, saves it in the ended list, and sets the exit code.
const finishReport = async ({ report, startedAtMs, note }: Report, flags: Flags): Promise<void> => {
  await recordEnded({ report, startedAtMs });
  if (flags.json) say(JSON.stringify(reportJson(report), null, 2));
  else if (report.reply) say(report.reply);
  tell(summaryLine(report, note));
  if (report.outcome !== "finished") process.exitCode = EXIT_CODES.failed;
};

// One worker run, from a checked folder to its report: what `talos workers
// start` and a board's worker step (`talos tasks <task> step`) both do. The
// message is read only once the folder is known to be allowed.
export type WorkerJob = {
  typedFolder: string;
  readMessage: () => Promise<string>;
  can: PermissionSet;
  timeoutMs: number;
  model?: string;
  effort?: string;
  name?: string;
  confirmEdit?: string;
  fromSession?: FromSession;
};

export const runWorkerJob = async (job: WorkerJob, deps: WorkersDeps): Promise<Report> => {
  const { typedFolder, can, timeoutMs, model, effort, fromSession } = job;
  const startedAtMs = Date.now();
  const set = PERMISSION_SETS[can];
  const place = await findWorkerPlace(typedFolder);
  const name = job.name ?? defaultWorkerName("problem" in place ? typedFolder : place.folderName);
  const base: WorkerReport = {
    id: crypto.randomUUID(),
    name,
    folder: "problem" in place ? typedFolder : place.folderName,
    can,
    toolsOffered: [...set.tools],
    account: null,
    ...(model && { model }),
    ...(effort && { effort }),
    outcome: "not-started",
    reply: "",
    turnedDown: [],
    seconds: 0,
    ...(fromSession && { fromSession }),
  };
  const notStarted = (cause: NotStartedCause | "no-claude", report: WorkerReport = base, note?: string): Report => ({ report: { ...report, outcome: "not-started", cause }, startedAtMs, ...(note && { note }) });
  if ("problem" in place) return notStarted("folder", base, `${place.problem} (talos folders)`);

  const message = await job.readMessage();
  if (!message) throw usageError("the message is empty", 'talos workers start <folder> "<message>"');
  if (can === "edit") await confirmEdit(place.path, job.confirmEdit);
  const command = deps.findClaudeCode();
  if (!command) return notStarted("no-claude");
  const account = await accountForWorker();
  if (account === "no-room") return notStarted("no-room");
  const withAccount: WorkerReport = { ...base, account: account?.account ?? null };

  // Counted from here, not startedAtMs: reading the message or confirming can take a while.
  const deadlineMs = Date.now() + timeoutMs + DEADLINE_GRACE_MS;
  const held = await takeSlot({ ...base, folder: place.folderName, path: place.path, account: withAccount.account, ownerPid: process.pid, startedAtMs, deadlineMs });
  if (!held) return notStarted("busy", withAccount);
  const isNameTaken = (await runningWorkers()).some((other) => other.slot !== held.record.slot && other.name === name);
  if (isNameTaken) {
    await held.free();
    throw cliError(`a worker called ${name} is running already`, "talos workers");
  }
  const result = await runInSlot(held.setProcessGroup, held.free, { account, command, place, message, set, timeoutMs, model, effort }, deps);
  if (account && result.usage) await noteWorkerUsage(account.account, result.usage).catch((error: unknown) => tell(`talos: couldn't note the worker's usage (${error})`));
  const { outcome, cause, reply, turnedDown, toolsOffered, seconds } = result;
  return { report: { ...withAccount, outcome, ...(cause && { cause }), reply, turnedDown, toolsOffered, seconds }, startedAtMs };
};

const startWorker = async (typedFolder: string, typedMessage: string | null, flags: Flags, deps: WorkersDeps): Promise<void> => {
  const can = readPermissionSet(flags.can);
  const timeoutMs = readTimeout(flags.timeout);
  const model = readModel(flags.model);
  const effort = readEffort(flags.effort);
  if (flags.name !== undefined && !isIdentifierName(flags.name)) throw usageError(`a worker's name is lowercase letters, numbers and dashes, like ${toIdentifierName(flags.name)}`);
  // `talos workers start stop` reads as starting one, so it couldn't be stopped.
  if (flags.name === "start") throw usageError("a worker can't be called start", "talos help workers");
  const fromSession = fromSessionOf(process.env, flags.fromSession);
  const job: WorkerJob = {
    typedFolder,
    readMessage: () => readMessage(typedMessage, deps),
    can,
    timeoutMs,
    ...(model && { model }),
    ...(effort && { effort }),
    ...(flags.name !== undefined && { name: flags.name }),
    ...(flags.confirmEdit !== undefined && { confirmEdit: flags.confirmEdit }),
    ...(fromSession && { fromSession }),
  };
  await finishReport(await runWorkerJob(job, deps), flags);
};

type RunWith = Pick<RunWorkerInput, "command" | "message" | "set" | "timeoutMs" | "model" | "effort"> & { account: WorkerAccount | null; place: Place };
// The slot is freed however the run ends.
const runInSlot = async (
  setProcessGroup: (processGroup: number) => Promise<void>,
  free: () => Promise<void>,
  { account, command, place, message, set, timeoutMs, model, effort }: RunWith,
  deps: WorkersDeps,
): Promise<WorkerResult> => {
  const stopping = new AbortController();
  const stop = () => stopping.abort();
  // A manager's token stays with the manager: its workers never get it.
  const { [ENV_KEYS.managerToken]: _token, [ENV_KEYS.managerName]: _name, ...ownEnv } = process.env;
  STOP_SIGNALS.forEach((signal) => process.on(signal, stop));
  try {
    return await deps.runWorker({
      command,
      folder: place.path,
      message,
      set,
      env: toEnv(buildSessionEnv(ownEnv, account?.env ?? {})),
      timeoutMs,
      ...(model && { model }),
      ...(effort && { effort }),
      onStarted: (processGroup) => void setProcessGroup(processGroup).catch((error: unknown) => tell(`talos: couldn't note the worker's processes (${error})`)),
      signal: stopping.signal,
    });
  } finally {
    STOP_SIGNALS.forEach((signal) => process.off(signal, stop));
    await free();
  }
};

const listRunning = async (flags: Flags): Promise<void> => {
  const running = await runningWorkers();
  const shown = running.map(({ id, name, folder, path, can, account, startedAtMs, deadlineMs, fromSession }) => ({
    id, name, folder, path, can, account, startedAt: new Date(startedAtMs).toISOString(), endsBy: new Date(deadlineMs).toISOString(), ...(fromSession && { fromSession }),
  }));
  if (flags.json) return say(JSON.stringify(shown, null, 2));
  if (shown.length === 0) return tell('talos: no workers running (talos workers start <folder> "<message>")');
  const rows = shown.map(({ name, folder, can, account, startedAt, path }) => [name, folder, can, account ?? "-", startedAt, showPath(path)]);
  say(formatTable(["worker", "folder", "can", "account", "started", "path"], rows, process.stdout.isTTY === true));
};

const listEnded = async (flags: Flags): Promise<void> => {
  const ended = await readEnded(flags.session);
  if (flags.json) return say(JSON.stringify(ended, null, 2));
  if (ended.length === 0) return tell("talos: no workers have ended");
  const rows = ended.map(({ name, folder, can, outcome, cause, turnedDown, endedAt }) => [name, folder, can, cause ? `${outcome} (${cause})` : outcome, String(turnedDown), endedAt]);
  say(formatTable(["worker", "folder", "can", "outcome", "turned down", "ended"], rows, process.stdout.isTTY === true));
};

// Its talos is asked to stop it, so the worker still reports and is listed as
// ended. If that talos doesn't in time, its Claude Code is killed here.
const stopWorker = async (name: string): Promise<void> => {
  const record = (await runningWorkers()).find((worker) => worker.name === name);
  if (!record) throw cliError(`there's no worker ${name} running`, "talos workers");
  process.kill(record.ownerPid, "SIGTERM");
  const giveUpAtMs = Date.now() + STOP_WAIT_MS;
  const isStillThere = async () => (await runningWorkers()).some((worker) => worker.id === record.id);
  const waitUntilGone = async (): Promise<boolean> => {
    if (!(await isStillThere())) return true;
    if (Date.now() >= giveUpAtMs) return false;
    await Bun.sleep(STOP_CHECK_EVERY_MS);
    return waitUntilGone();
  };
  if (!(await waitUntilGone())) killWorkerGroup(record);
  say(`stopped ${name}`);
};

export const runWorkersCommand = async (command: WorkersCommand, flags: Flags, deps: WorkersDeps = REAL_WORKER_DEPS): Promise<void> => {
  const swept = await sweepWorkers(Date.now());
  if (swept.length > 0) tell(`talos: ended leftover workers: ${swept.join(", ")}`);
  if (command.name === "workers-start") return startWorker(command.folder, command.message, flags, deps);
  if (command.name === "workers-stop") return stopWorker(command.workerName);
  return flags.ended ? listEnded(flags) : listRunning(flags);
};
