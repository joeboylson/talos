// The managers commands: a person (or script) adds, starts, stops and lists
// managers; a manager runs as a talos session, whose Claude Code runs next,
// step, claim, report, tune and suggest as itself, and its hook before every
// tool call. The server holds the rules; talos gives the manager its token,
// its tools and its hook.
import { lstat, mkdir, readdir, realpath, rm } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { ENV_KEYS, MANAGER_LIMITS, buildIdentifier, parseJsonOrNull, type ManagerLimits, type ManagerNext, type ManagerScope, type ManagerStarted, type ManagerTask, type ManagerTune, type ManagerView, type StepGiven, type StepReported } from "talos-shared";
import { accountOfSession, accountToStartOn, highestUsagePercent, startOnAccount } from "../accounts";
import { say, tell } from "../ask";
import { REAL_BOARDS_DEPS, callManagers, doStep, isInsideFolder, prepareStep, workerMessage, type BoardsDeps, type ServerLink, type StepCalls, type StepPlan } from "../boards";
import { cliError, formatTable, usageError, type Flags } from "../cli";
import type { ManagersCommand } from "../commands";
import { CREDENTIALS_FOLDER_MODE, RUNNER_SCRIPT, TALOS_FOLDER } from "../constants";
import { pageAddress } from "../machine-commands";
import { talosCommandLine } from "../service";
import { machineNameOrFail } from "../session-commands";
import { claimTalosFolder, readIfThere, writePrivately } from "../talos-folder";
import { connectToSessions, type SessionsConnection } from "../talos-sessions";
import { confirmEdit, findWorkerPlace } from "../workers";
import { MANAGERS_FOLDER, SUGGESTION_FILE, managerFile, reportFileName } from "./constants";
import { decideToolCall, managerPrompt, managerSettings, managerTools, scopeInWords, type Claim } from "./manager-rules";

// This machine's record of a manager it runs. `sessionId` is the talos
// session it runs as; `folder` the real path it was started in (and its
// edits were confirmed for).
export type ManagerFile = { name: string; token: string; sessionId: string; folder: string; claims: Record<string, Claim> };

// The session runner calls managers use: start one as a session, stop it.
export type ManagerSessions = Pick<SessionsConnection, "ensureRunning" | "isRunning" | "sessions" | "start" | "send" | "stop">;
const REAL_SESSIONS: ManagerSessions = connectToSessions({ home: TALOS_FOLDER, runnerScript: RUNNER_SCRIPT });

const MS_PER_HOUR = 3_600_000;
const WORKERS_SWITCH = { on: true, off: false } as const;
// What the board says, or talos says, when a manager has reached a limit: its session is stopped.
const LIMIT_REACHED = "(limit-reached)";

const isManagerFile = (value: unknown): value is ManagerFile =>
  typeof value === "object" &&
  value !== null &&
  typeof Reflect.get(value, "token") === "string" &&
  typeof Reflect.get(value, "sessionId") === "string" &&
  typeof Reflect.get(value, "folder") === "string" &&
  typeof Reflect.get(value, "claims") === "object";

export const readManagerFile = async (name: string): Promise<ManagerFile | null> => {
  const read = parseJsonOrNull((await readIfThere(managerFile(name))) ?? "null");
  return isManagerFile(read) ? read : null;
};

const writeManagerFile = async (file: ManagerFile): Promise<void> => {
  await claimTalosFolder();
  await mkdir(MANAGERS_FOLDER, { recursive: true, mode: CREDENTIALS_FOLDER_MODE });
  await writePrivately(managerFile(file.name), JSON.stringify(file, null, 2));
};

// shortcut: two of a manager's commands at the same moment can each write
// the file and lose the other's claim; the hook then refuses that folder's
// edits (it fails closed). Add a lock if managers ever claim in parallel.
const changeClaims = async (name: string, change: (claims: Record<string, Claim>) => Record<string, Claim>): Promise<void> => {
  const file = await readManagerFile(name);
  if (file !== null) await writeManagerFile({ ...file, claims: change(file.claims) });
};

const listOf = (typed: string | undefined): string[] | undefined => (typed === undefined ? undefined : typed.split(",").map((item) => item.trim()).filter((item) => item !== ""));

const numberOf = (typed: string | undefined, flag: string): number | undefined => {
  if (typed === undefined) return undefined;
  const read = Number(typed.replace(/%$/, ""));
  if (!Number.isFinite(read) || read <= 0) throw usageError(`${flag} is a number above 0, not ${typed}`, "talos help managers");
  return read;
};

// The settings `add` sends, from its flags; the server checks them.
export const settingsFromFlags = async (name: string, flags: Flags): Promise<Record<string, unknown>> => {
  if (flags.board === undefined) throw usageError("say which board it manages", `talos managers add ${name} --board <board>`);
  const workersTyped = flags.workers ?? "on";
  if (!(workersTyped in WORKERS_SWITCH)) throw usageError(`--workers is on or off, not ${workersTyped}`, "talos help managers");
  const scope: ManagerScope = {
    ...(flags.tasks !== undefined && { tasks: listOf(flags.tasks) }),
    ...(flags.children && { children: true }),
    ...(flags.steps !== undefined && { steps: listOf(flags.steps) }),
    ...(flags.types !== undefined && { types: listOf(flags.types) }),
  };
  if (flags.children && scope.tasks === undefined) throw usageError("--children takes in the sub-tasks of the tasks --tasks names", `talos managers add ${name} --tasks <a,b> --children`);
  const steps = numberOf(flags.limitSteps, "--limit-steps");
  const hours = numberOf(flags.limitHours, "--limit-hours");
  const usage = numberOf(flags.limitUsage, "--limit-usage");
  const limits: ManagerLimits = { ...(steps !== undefined && { steps }), ...(hours !== undefined && { hours }), ...(usage !== undefined && { usage }) };
  const promptFile = flags.prompt === undefined ? null : Bun.file(flags.prompt);
  if (promptFile !== null && !(await promptFile.exists())) throw cliError(`there's no file ${flags.prompt}`);
  return {
    name,
    board: flags.board,
    scope,
    workers: WORKERS_SWITCH[workersTyped as keyof typeof WORKERS_SWITCH],
    ...(flags.except !== undefined && { except: listOf(flags.except) }),
    limits,
    ...(promptFile !== null && { prompt: await promptFile.text() }),
  };
};

const limitsInWords = ({ steps, hours, usage }: ManagerLimits): string =>
  [steps !== undefined ? `${steps} steps` : "", hours !== undefined ? `${hours}h` : "", usage !== undefined ? `${usage}% usage` : ""].filter((part) => part !== "").join(", ") || "-";

const listManagers = async (link: ServerLink, flags: Flags): Promise<void> => {
  const managers = await callManagers<ManagerView[]>(link, "GET", []);
  if (flags.json) return say(JSON.stringify(managers, null, 2));
  if (managers.length === 0) return tell("talos: no managers yet (talos managers add <name> --board <board>)");
  const rows = managers.map((manager) => [
    manager.name,
    manager.board,
    scopeInWords(manager.scope),
    manager.workers ? "workers" : manager.except.length > 0 ? `itself (but ${manager.except.join(", ")})` : "itself",
    limitsInWords(manager.limits),
    manager.isRunning ? `running since ${manager.startedAt}` : "stopped",
    String(manager.stepsDone),
    String(manager.refusals),
  ]);
  say(formatTable(["manager", "board", "scope", "steps by", "limits", "state", "steps", "refused"], rows, process.stdout.isTTY === true));
};

const addManager = async (link: ServerLink, name: string, flags: Flags): Promise<void> => {
  const added = await callManagers<ManagerView>(link, "POST", [], await settingsFromFlags(name, flags));
  say(added.name);
  tell(`talos: added manager ${added.name} to ${added.board}: ${scopeInWords(added.scope)} (talos managers ${added.name} start)`);
};

const isSessionRunning = async (sessions: ManagerSessions, sessionId: string): Promise<boolean> =>
  (await sessions.isRunning()) && (await sessions.sessions()).some((session) => session.sessionId === sessionId);

// Starts the manager as a talos session here, locked to its tools, with its
// first message sent. The session runner ends it at its hours; the board
// refuses its steps past its steps, and talos stops it then (and past its
// usage). However it ends, the session runner tells the server (see
// endManagerSession), so its token stops working.
const startManager = async (link: ServerLink, name: string, typedFolder: string | null, flags: Flags, sessions: ManagerSessions): Promise<void> => {
  const running = await readManagerFile(name);
  if (running !== null && (await isSessionRunning(sessions, running.sessionId))) throw cliError(`manager ${name} is running here already`, `talos managers ${name} stop`);
  const place = await findWorkerPlace(typedFolder ?? ".");
  if ("problem" in place) throw cliError(place.problem, "talos folders");
  await confirmEdit(place.path, flags.confirmEdit);
  await sessions.ensureRunning();
  const sessionId = crypto.randomUUID();
  const { settings, token } = await callManagers<ManagerStarted>(link, "POST", [name, "start"], { sessionId });
  const hours = settings.limits.hours ?? MANAGER_LIMITS.defaultHours;
  // However starting fails from here, the server is told, so it isn't left running.
  const startSession = async (): Promise<void> => {
    await writeManagerFile({ name, token, sessionId, folder: place.path, claims: {} });
    const account = await accountToStartOn();
    const set = managerTools(name, settings.workers);
    const started = await startOnAccount(sessionId, account, () =>
      sessions.start(sessionId, place.folderName, place.path, {
        name,
        ...(account && { env: account.env }),
        locked: {
          tools: [...set.tools],
          allowedTools: [...set.allowedTools],
          settings: managerSettings([...talosCommandLine(), "managers", "hook"]),
          // In its environment only, so its own talos commands carry it; never in
          // its command line or its conversation.
          env: { [ENV_KEYS.managerName]: name, [ENV_KEYS.managerToken]: token },
          stopAfterMs: hours * MS_PER_HOUR,
          ...(flags.model !== undefined && { model: flags.model }),
        },
      }),
    );
    if (!started.ok) throw cliError(`manager ${name} couldn't start: ${started.reason}`);
  };
  try {
    await startSession();
  } catch (error) {
    await rm(managerFile(name), { force: true });
    await callManagers(link, "POST", [name, "stop"], { sessionId });
    throw error;
  }
  const sent = await sessions.send(sessionId, managerPrompt(settings));
  if (!sent.ok) tell(`talos: manager ${name} started, but its first message didn't go in (${sent.reason})`);
  const machineName = await machineNameOrFail();
  say(`started ${buildIdentifier(["machines", machineName, "sessions", sessionId])}`);
  say(pageAddress(["sessions", machineName, sessionId]));
  tell(`talos: manager ${name} is working ${settings.board} (${scopeInWords(settings.scope)}) from ${place.folderName} for up to ${hours}h; talos managers ${name} stop ends it`);
};

// Its token stops working at once; its session here is ended too.
const stopManager = async (link: ServerLink, name: string, sessions: ManagerSessions): Promise<void> => {
  await callManagers(link, "POST", [name, "stop"]);
  const running = await readManagerFile(name);
  if (running !== null && (await isSessionRunning(sessions, running.sessionId))) await sessions.stop(running.sessionId);
  await rm(managerFile(name), { force: true });
  say(`stopped ${name}`);
};

const readManagerFiles = async (): Promise<ManagerFile[]> => {
  const names = await readdir(MANAGERS_FOLDER).catch(() => []);
  const files = await Promise.all(names.filter((fileName) => fileName.endsWith(".json")).map((fileName) => readManagerFile(fileName.slice(0, -".json".length))));
  return files.filter((file): file is ManagerFile => file !== null);
};

// Each running manager's session, by session id, with its name: the page
// marks those sessions as managers.
export const managerSessions = async (): Promise<Record<string, string>> => Object.fromEntries((await readManagerFiles()).map((file) => [file.sessionId, file.name]));

// A session ended (the session runner says so, however it ended): if it was a
// manager's, the server is told, so its token stops working, and its file goes.
// The file goes only once the server knows, so a later check (connect.ts's
// forgetRunnerSessions) still finds it and tells it again.
export const endManagerSession = async (sessionId: string, readLink: () => Promise<ServerLink> = REAL_BOARDS_DEPS.readLink): Promise<void> => {
  const ended = (await readManagerFiles()).find((file) => file.sessionId === sessionId);
  if (ended === undefined) return;
  // Its session id, so a newer run of the same manager isn't stopped with it.
  await callManagers(await readLink(), "POST", [ended.name, "stop"], { sessionId });
  await rm(managerFile(ended.name), { force: true });
};

// A manager past a limit: the reason is told, then its own session is
// stopped (which ends this command too, since it runs inside it).
const stopOwnSessionAtLimit = async (name: string, error: unknown, sessions: ManagerSessions): Promise<void> => {
  const isLimit = error instanceof Error && error.message.includes(LIMIT_REACHED);
  const file = isLimit ? await readManagerFile(name) : null;
  if (file === null) return;
  tell(`talos: ${error instanceof Error ? error.message : String(error)}; its session stops now`);
  await sessions.stop(file.sessionId);
};

const managerLink = (link: ServerLink, name: string): ServerLink => {
  if (link.managerToken === undefined) throw cliError(`only manager ${name} runs this: talos gives it its token when it starts it`, `talos managers ${name} start`);
  return link;
};

const stateOf = (task: ManagerTask): string =>
  task.heldBecause !== undefined ? `held: ${task.heldBecause}` : task.claimedBy !== undefined ? `claimed by ${task.claimedBy}` : task.waitingFor.length > 0 ? `waiting: ${task.waitingFor.join("; ")}` : "ready";

const WAY_TEXT = { step: "step it", claim: "claim it", none: "a person moves it" } as const;

const showNext = async (link: ServerLink, name: string, flags: Flags): Promise<void> => {
  const next = await callManagers<ManagerNext>(link, "POST", [name, "next"]);
  if (flags.json) return say(JSON.stringify(next, null, 2));
  if (next.tasks.length === 0) return tell(`talos: nothing open in ${name}'s scope: stop`);
  const rows = next.tasks.map((task) => [task.id, task.type, task.step, WAY_TEXT[task.way], stateOf(task), task.title]);
  say(formatTable(["task", "type", "step", "how", "state", "title"], rows, process.stdout.isTTY === true));
};

// Usage is this machine's to know: the board can't see it. The account is
// the one its session runs on now.
const checkUsage = async (name: string, next: ManagerNext): Promise<void> => {
  const limit = next.settings.limits.usage;
  const sessionId = (await readManagerFile(name))?.sessionId;
  const account = sessionId === undefined ? null : await accountOfSession(sessionId);
  if (limit === undefined || account === null) return;
  const percent = await highestUsagePercent(account, Date.now());
  if (percent !== null && percent >= limit) throw cliError(`${name} has reached its usage limit: ${account} is at ${percent}% (limit ${limit}%) ${LIMIT_REACHED}`);
};

// A question in a report reaches a running manager to forward to the
// board's owner as a decision (the board keeps it too, for the page).
const forwardLine = (question: string): string => `talos: forward this to the board's owner now, as a decision (ask_decision, the question exactly as written, 2 to 4 choices): ${question}`;

const managerStepCalls = (link: ServerLink, name: string, taskId: string, action: "step" | "claim"): StepCalls => ({
  give: (asked) => callManagers<StepGiven>(link, "POST", [name, "tasks", taskId, action], asked),
  report: (body) => callManagers<StepReported>(link, "POST", [name, "tasks", taskId, "report"], body),
  handBack: (body) => callManagers(link, "POST", [name, "tasks", taskId, "hand-back"], body),
  questionLine: forwardLine,
});

// The task as the manager sees it, and its plan. One it may not move this
// way goes to the server anyway, with nothing run first, so the board
// refuses it and counts the refusal.
const planFor = async (link: ServerLink, name: string, taskId: string, action: "step" | "claim"): Promise<{ next: ManagerNext; plan: StepPlan } | null> => {
  const next = await callManagers<ManagerNext>(link, "POST", [name, "next"]);
  const task = next.tasks.find((each) => each.id === taskId);
  if (task === undefined || task.way !== action) {
    await callManagers(link, "POST", [name, "tasks", taskId, action], {});
    return null;
  }
  if (task.heldBecause !== undefined || task.claimedBy !== undefined || task.waitingFor.length > 0) throw cliError(`${taskId} can't be taken now (${stateOf(task)})`, `talos managers ${name} next`);
  await checkUsage(name, next);
  const plan: StepPlan = { boardId: next.boardId, taskId, how: task.how, refs: task.refs, ...(next.setup !== undefined && { setup: next.setup }), ...(next.facts !== undefined && { facts: next.facts }) };
  return { next, plan };
};

// A manager's workers edit only where a person confirmed when starting it,
// never where the manager itself says (--confirm-edit).
const stepTask = async (link: ServerLink, name: string, taskId: string, flags: Flags, deps: BoardsDeps): Promise<void> => {
  const planned = await planFor(link, name, taskId, "step");
  if (planned === null) return;
  const file = await readManagerFile(name);
  const { confirmEdit: _notTheManagers, ...ownFlags } = flags;
  await doStep(planned.plan, managerStepCalls(link, name, taskId, "step"), ownFlags, deps, file?.folder);
};

const claimTask = async (link: ServerLink, name: string, taskId: string, deps: BoardsDeps): Promise<void> => {
  const planned = await planFor(link, name, taskId, "claim");
  if (planned === null) return;
  const file = await readManagerFile(name);
  if (file === null) throw cliError(`manager ${name} isn't running on this machine`, `talos managers ${name} start`);
  const { place, facts } = await prepareStep(planned.plan, deps);
  // Its file tools reach only the folder it was started in.
  if (!isInsideFolder(file.folder, place.path)) throw cliError(`${taskId}'s folder ${place.folderName} is outside the folder ${name} was started in, so it can't work there; step it with a worker instead`);
  const given = await callManagers<StepGiven>(link, "POST", [name, "tasks", taskId, "claim"], { facts });
  if (given.kind !== "worker") throw cliError(`${taskId} at ${given.step} isn't a worker's step`);
  await changeClaims(name, (claims) => ({ ...claims, [taskId]: { path: place.path, can: given.can, untilIso: given.untilIso } }));
  const reportFile = join(place.path, reportFileName(taskId));
  const readOnly = given.can === "read" ? ["This is a read step: change no files there except your report."] : [];
  const lines = [`Claimed ${taskId} at ${given.step}. Work in: ${place.path}`, ...readOnly, `When done, write your FHIR report (JSON) to ${reportFile} and run: talos managers ${name} report ${taskId} ${reportFile}`];
  say(`${lines.join("\n")}\n\n${workerMessage(given.briefing, given.assignment)}`);
};

// A path as it really is: the nearest folder that's there with its links
// followed, and the rest of the path after it.
export const realPathOf = async (path: string): Promise<string> => {
  const real = await realpath(path).catch(() => null);
  if (real !== null) return real;
  const parent = dirname(path);
  return parent === path ? path : join(await realPathOf(parent), basename(path));
};

const reportTask = async (link: ServerLink, name: string, taskId: string, typedFile: string): Promise<void> => {
  const claim = (await readManagerFile(name))?.claims[taskId];
  if (claim === undefined) throw cliError(`${name} hasn't claimed ${taskId} on this machine`, `talos managers ${name} claim ${taskId}`);
  // Only a file in the claimed task's folder, so a report can't carry
  // anything else on this machine to the server.
  const path = await realPathOf(resolve(typedFile));
  if (!isInsideFolder(claim.path, path)) throw cliError(`a report is a file in ${taskId}'s folder (${claim.path})`);
  if ((await lstat(path).catch(() => null))?.isFile() !== true) throw cliError(`there's no file ${typedFile}`);
  const report = parseJsonOrNull(await Bun.file(path).text());
  if (report === null) throw cliError(`${typedFile} isn't JSON: write the FHIR report as JSON`);
  // A refused report ends the board's claim too: it claims again to retry.
  const reported = await callManagers<StepReported>(link, "POST", [name, "tasks", taskId, "report"], { report }).finally(() => changeClaims(name, ({ [taskId]: _done, ...others }) => others));
  await rm(path, { force: true });
  reported.questions.forEach((question) => tell(forwardLine(question)));
  say(`${taskId}\t${reported.step}`);
  tell(`talos: ${taskId} is at ${reported.step} now`);
};

// Suggestions: see docs/LOOP_PLAN.md, phase 5.

const showTune = async (link: ServerLink, name: string, flags: Flags): Promise<void> => {
  const tuned = await callManagers<ManagerTune>(link, "POST", [name, "tune"]);
  if (flags.json) return say(JSON.stringify(tuned, null, 2));
  const { candidate, pending } = tuned;
  const pendingLines = pending === null ? ["pending: none"] : [`pending: ${pending.step}: ${pending.change} (by ${pending.by})`];
  if (candidate === null) return say(["candidate: none (no step is corrected often enough)", ...pendingLines].join("\n"));
  const kinds = Object.entries(candidate.byKind).map(([kind, count]) => `${kind} ${count}`).join(", ");
  const lines = [
    `candidate: ${candidate.step} (${candidate.corrections} corrections: ${kinds})`,
    ...candidate.recentReasons.map((reason) => `  recent: ${reason}`),
    `  instructions now: ${candidate.instructionsNow ?? "(none)"}`,
    ...candidate.rejectedBefore.map(({ change, rejectedBecause }) => `  rejected before: ${change} (because: ${rejectedBecause})`),
    ...pendingLines,
  ];
  say(lines.join("\n"));
};

// Only a file in the folder it was started in, as with a report.
const sendSuggestion = async (link: ServerLink, name: string, typedFile: string): Promise<void> => {
  const file = await readManagerFile(name);
  if (file === null) throw cliError(`manager ${name} isn't running on this machine`, `talos managers ${name} start`);
  const path = await realPathOf(resolve(file.folder, typedFile));
  if (!isInsideFolder(file.folder, path)) throw cliError(`a suggestion is a file in ${name}'s folder (${join(file.folder, SUGGESTION_FILE)})`);
  if ((await lstat(path).catch(() => null))?.isFile() !== true) throw cliError(`there's no file ${typedFile}`);
  const suggestion = parseJsonOrNull(await Bun.file(path).text());
  if (suggestion === null) throw cliError(`${typedFile} isn't JSON: write the suggestion as JSON`);
  const sent = await callManagers<{ step: string }>(link, "POST", [name, "suggest"], suggestion);
  await rm(path, { force: true });
  say(sent.step);
  tell(`talos: suggested a change to ${sent.step}; it waits for a person on the page`);
};

type HookInput = { tool_name?: unknown; tool_input?: unknown; cwd?: unknown };
const EDIT_PATH_KEYS = ["file_path", "notebook_path"] as const;

const denial = (reason: string): string => JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } });

// What the hook prints for one tool call: nothing lets it go on, a denial
// stops it. Anything it can't read is denied.
export const hookAnswer = async (raw: string, env: Record<string, string | undefined>): Promise<string> => {
  const name = env[ENV_KEYS.managerName];
  const token = env[ENV_KEYS.managerToken];
  const file = name === undefined ? null : await readManagerFile(name);
  if (name === undefined || token === undefined || file === null || file.token !== token) return denial("this isn't a manager talos started");
  const input = parseJsonOrNull(raw) as HookInput | null;
  const tool = typeof input?.tool_name === "string" ? input.tool_name : "";
  const toolInput = typeof input?.tool_input === "object" && input.tool_input !== null ? (input.tool_input as Record<string, unknown>) : {};
  const cwd = typeof input?.cwd === "string" ? input.cwd : file.folder;
  const typedPath = EDIT_PATH_KEYS.map((key) => toolInput[key]).find((value): value is string => typeof value === "string");
  const realPath = typedPath === undefined ? undefined : await realPathOf(isAbsolute(typedPath) ? typedPath : resolve(cwd, typedPath));
  const command = typeof toolInput.command === "string" ? toolInput.command : undefined;
  const decision = decideToolCall({ tool, ...(command !== undefined && { command }), ...(realPath !== undefined && { realPath }) }, name, file.claims, file.folder, Date.now());
  return decision === null ? "" : denial(decision);
};

const runHook = async (deps: BoardsDeps): Promise<void> => {
  const answer = await deps
    .readStdin()
    .then((raw) => hookAnswer(raw, process.env))
    .catch((error: unknown) => denial(`the manager's hook failed: ${error}`));
  if (answer !== "") say(answer);
};

const runOwnCommand = (own: ServerLink, command: Exclude<ManagersCommand, { name: "managers-hook" | "managers-list" | "managers-add" | "managers-start" | "managers-stop" }>, flags: Flags, deps: BoardsDeps): Promise<void> => {
  if (command.name === "managers-next") return showNext(own, command.managerName, flags);
  if (command.name === "managers-step") return stepTask(own, command.managerName, command.taskId, flags, deps);
  if (command.name === "managers-claim") return claimTask(own, command.managerName, command.taskId, deps);
  if (command.name === "managers-tune") return showTune(own, command.managerName, flags);
  if (command.name === "managers-suggest") return sendSuggestion(own, command.managerName, command.file);
  return reportTask(own, command.managerName, command.taskId, command.file);
};

export const runManagersCommand = async (command: ManagersCommand, flags: Flags, deps: BoardsDeps = REAL_BOARDS_DEPS, sessions: ManagerSessions = REAL_SESSIONS): Promise<void> => {
  if (command.name === "managers-hook") return runHook(deps);
  const link = await deps.readLink();
  if (command.name === "managers-list") return listManagers(link, flags);
  if (command.name === "managers-add") return addManager(link, command.managerName, flags);
  if (command.name === "managers-start") return startManager(link, command.managerName, command.folder, flags, sessions);
  if (command.name === "managers-stop") return stopManager(link, command.managerName, sessions);
  const own = managerLink(link, command.managerName);
  try {
    await runOwnCommand(own, command, flags, deps);
  } catch (error) {
    await stopOwnSessionAtLimit(command.managerName, error, sessions);
    throw error;
  }
};
