// Managers on the server (docs/LOOP_PLAN.md, phase 4): each is kept beside its
// board, and the board refuses anything a manager tries outside its scope or
// the wrong way of working. All pure: the routes read, save and log.
import { BOARD_LIMITS, MANAGER_LIMITS, isIdentifierName, type BoardHow, type BoardRefusal, type ManagerLimits, type ManagerNext, type ManagerScope, type ManagerSettings, type ManagerTask, type ManagerView, type ManagerWay } from "talos-shared";
import type { Read } from "./board-requests";
import { DONE, inScope, nextFor, taskOf, type Board, type How, type Next } from "./talos-board";

// Kept on the board's row. `tokenHash` and `sessionId` (the talos session it
// runs as) are there only while it runs; the token itself goes once, to the
// machine that starts it.
export type ManagerRecord = Omit<ManagerSettings, "board"> & { tokenHash?: string; sessionId?: string; startedAtIso?: string; stepsDone: number; refusals: number };

// What a manager asks the board to do with a task.
export type ManagerAction = "step" | "claim" | "report" | "hand-back";

// A claim a manager holds says so, so its report (or its worker's) matches it.
export const managerClaimer = (name: string): string => `manager:${name}`;

// `talos managers add <name>` and `talos managers hook` read these as actions.
const RESERVED_NAMES = ["add", "hook"];
const MS_PER_HOUR = 3_600_000;
const MAX_PERCENT = 100;
const MAX_ID = 100;

const unreadable = (reason: string): { unreadable: string } => ({ unreadable: reason });
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isNameList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.length <= BOARD_LIMITS.maxScopeItems && value.every((item) => typeof item === "string" && item.trim() !== "" && item.length <= MAX_ID);
const isWholeNumberUpTo = (value: unknown, max: number): value is number => typeof value === "number" && Number.isInteger(value) && value > 0 && value <= max;

const readScope = (value: unknown): Read<ManagerScope> => {
  if (value === undefined) return { value: {} };
  if (!isRecord(value)) return unreadable("scope is an object");
  const { tasks, children, steps, types } = value;
  const hasOnlyKnownKeys = Object.keys(value).every((key) => ["tasks", "children", "steps", "types"].includes(key));
  const isGood = hasOnlyKnownKeys && [tasks, steps, types].every((list) => list === undefined || isNameList(list)) && (children === undefined || typeof children === "boolean");
  if (!isGood) return unreadable("scope has tasks, steps and types (lists of names) and children (true or false)");
  return { value: { ...(tasks !== undefined && { tasks }), ...(children !== undefined && { children }), ...(steps !== undefined && { steps }), ...(types !== undefined && { types }) } as ManagerScope };
};

const readLimits = (value: unknown): Read<ManagerLimits> => {
  if (value === undefined) return { value: {} };
  if (!isRecord(value)) return unreadable("limits is an object");
  const { steps, hours, usage } = value;
  if (Object.keys(value).some((key) => !["steps", "hours", "usage"].includes(key))) return unreadable("limits has steps, hours and usage");
  if (steps !== undefined && !isWholeNumberUpTo(steps, MANAGER_LIMITS.maxSteps)) return unreadable(`limits.steps is a whole number from 1 to ${MANAGER_LIMITS.maxSteps}`);
  if (hours !== undefined && !(typeof hours === "number" && hours > 0 && hours <= MANAGER_LIMITS.maxHours)) return unreadable(`limits.hours is more than 0 and ${MANAGER_LIMITS.maxHours} at most`);
  if (usage !== undefined && !isWholeNumberUpTo(usage, MAX_PERCENT)) return unreadable("limits.usage is a percent from 1 to 100");
  return { value: { ...(steps !== undefined && { steps }), ...(hours !== undefined && { hours }), ...(usage !== undefined && { usage }) } };
};

// A new manager's settings, from a person or the owner's machine.
export const readManagerSettings = (body: unknown): Read<ManagerSettings> => {
  if (!isRecord(body)) return unreadable("a manager is a JSON object");
  const { name, board, workers, except, prompt } = body;
  if (typeof name !== "string" || !isIdentifierName(name) || RESERVED_NAMES.includes(name)) return unreadable("a manager's name is lowercase letters, numbers and dashes (not add or hook)");
  if (typeof board !== "string" || board.trim() === "") return unreadable("say which board it manages");
  if (typeof workers !== "boolean") return unreadable("workers is true or false");
  if (except !== undefined && !isNameList(except)) return unreadable("except is a list of steps");
  if (workers && except !== undefined && except.length > 0) return unreadable("except is for a manager without workers: with workers, every worker step goes to a worker already");
  if (prompt !== undefined && !(typeof prompt === "string" && prompt.trim() !== "" && prompt.length <= MANAGER_LIMITS.maxPromptChars)) return unreadable(`prompt is text of up to ${MANAGER_LIMITS.maxPromptChars} characters`);
  const scope = readScope(body.scope);
  if (!("value" in scope)) return scope;
  const limits = readLimits(body.limits);
  if (!("value" in limits)) return limits;
  return { value: { name, board, scope: scope.value, workers, except: except ?? [], limits: limits.value, ...(prompt !== undefined && { prompt }) } };
};

// Steps the scope or `except` names that the workflow doesn't have: a typo
// would quietly leave the manager with nothing (or a worker step done by itself).
export const unknownSteps = (board: Board, settings: ManagerSettings): string[] =>
  [...(settings.scope.steps ?? []), ...settings.except].filter((step) => step !== DONE && board.workflow.steps[step] === undefined);

export const newManager = ({ board: _board, ...settings }: ManagerSettings): ManagerRecord => ({ ...settings, stepsDone: 0, refusals: 0 });

export const settingsOf = ({ tokenHash: _tokenHash, sessionId: _sessionId, startedAtIso: _startedAtIso, stepsDone: _stepsDone, refusals: _refusals, ...settings }: ManagerRecord, board: string): ManagerSettings => ({ ...settings, board });

export const viewOfManager = (manager: ManagerRecord, board: string): ManagerView => ({
  ...settingsOf(manager, board),
  isRunning: manager.tokenHash !== undefined,
  ...(manager.startedAtIso !== undefined && { startedAt: manager.startedAtIso }),
  ...(manager.sessionId !== undefined && { sessionId: manager.sessionId }),
  stepsDone: manager.stepsDone,
  refusals: manager.refusals,
});

const howOf = (how: How): BoardHow => (how.kind === "worker" ? `worker-${how.can}` : how.kind);

// How this manager moves a task at its step: a worker's step it claims when it
// works without workers (unless the step is in `except`); everything else it
// steps; a wait nobody but a person moves.
export const wayFor = (manager: ManagerRecord, next: Pick<Next, "how" | "step">): ManagerWay => {
  if (next.how.kind === "wait" || next.how.kind === "unknown") return "none";
  const doesItItself = next.how.kind === "worker" && !manager.workers && !manager.except.includes(next.step);
  return doesItItself ? "claim" : "step";
};

const refuse = (code: string, reason: string): BoardRefusal => ({ code, reason });

// Why the board turns this down, or undefined. A limit reached stops every
// step and claim; a report or hand-back still goes through, so work under way
// isn't lost.
export const managerRefusal = (board: Board, manager: ManagerRecord, taskId: string, action: ManagerAction, nowMs: number): BoardRefusal | undefined => {
  const startedMs = manager.startedAtIso === undefined ? nowMs : Date.parse(manager.startedAtIso);
  const isTaking = action === "step" || action === "claim";
  const { steps, hours } = manager.limits;
  if (isTaking && hours !== undefined && nowMs - startedMs >= hours * MS_PER_HOUR) return refuse("limit-reached", `${manager.name} has run for its ${hours}h: stop now`);
  if (isTaking && steps !== undefined && manager.stepsDone >= steps) return refuse("limit-reached", `${manager.name} has taken its ${steps} steps: stop now`);
  const task = taskOf(board, taskId);
  if (task === undefined) return refuse("unknown-task", `there is no task ${taskId}`);
  if (!inScope(board, task, manager.scope)) return refuse("out-of-scope", `${taskId} (${task.type} at ${task.step}) is outside ${manager.name}'s scope: leave it`);
  if (!isTaking) return undefined;
  const next = nextFor(board, { tasks: [taskId] }).find((each) => each.id === taskId);
  if (next === undefined) return refuse("done", `${taskId} is done already`);
  const way = wayFor(manager, next);
  if (way === "none") return refuse("wrong-way", `${taskId} waits at ${task.step}: only a signed-in person moves it`);
  if (action === way) return undefined;
  if (action === "claim" && next.how.kind !== "worker") return refuse("wrong-way", `${taskId} is at ${task.step}, which the board does itself: step it`);
  if (action === "claim" && manager.workers) return refuse("wrong-way", `${manager.name} works through workers: step ${taskId}, don't claim it`);
  if (action === "claim") return refuse("wrong-way", `${task.step} always goes to a worker, so it's done independently: step ${taskId}, don't claim it`);
  return refuse("wrong-way", `${manager.name} does worker steps itself: claim ${taskId}, do it and report it`);
};

// The manager's view: its open tasks, how each moves for it, and what holds
// each (the board's waits, plus questions that block shipping).
export const managerNext = (board: Board, manager: ManagerRecord, boardName: string, boardId: string, holdsFor: (taskId: string) => string[]): ManagerNext => {
  const tasks: ManagerTask[] = nextFor(board, manager.scope).map((next) => ({
    id: next.id,
    title: next.title,
    type: next.type,
    step: next.step,
    how: howOf(next.how),
    way: wayFor(manager, next),
    refs: taskOf(board, next.id)?.refs ?? {},
    waitingFor: [...next.waitingFor, ...holdsFor(next.id)],
    ...(next.heldBecause !== undefined && { heldBecause: next.heldBecause }),
    ...(next.claimedBy !== undefined && { claimedBy: next.claimedBy }),
  }));
  const { setup, facts } = board.workflow;
  return { settings: settingsOf(manager, boardName), boardId, ...(setup !== undefined && { setup }), ...(facts !== undefined && { facts }), tasks };
};

export const withManager = (managers: ManagerRecord[], changed: ManagerRecord): ManagerRecord[] => managers.map((each) => (each.name === changed.name ? changed : each));
