import { ASSIGNMENT_LIMITS as LIMITS } from "./limits";
import { findMachinePath } from "./paths";
import type { Board, Change, Refusal, Requirement, Step, Task, TaskType, Workflow } from "./shapes";

// A task's sub-tasks, and theirs, down this many levels.
export const MAX_SUBTASK_LEVELS = 3;

// `atIso`: when it's added, which a wait's deadline counts from if the task starts at one.
export type NewTask = { id: string; title: string; type: TaskType; parent?: string; refs?: Record<string, string>; requirements?: Requirement[]; atIso?: string };

const refuse = (code: string, reason: string): { refused: Refusal } => ({ refused: { code, reason } });
const isText = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";

export const createBoard = (workflow: Workflow): Board => ({
  workflow,
  tasks: [],
  assignments: [],
  notes: [],
  signals: {},
  suggestions: { rejected: [], accepted: [] },
});

export const taskOf = (board: Board, id: string): Task | undefined => board.tasks.find((task) => task.id === id);

export const childrenOf = (board: Board, id: string): Task[] => board.tasks.filter((task) => task.parent === id);

// The parent first, then its parent, up to the top task.
export const ancestorsOf = (board: Board, id: string): Task[] => {
  const climb = (from: Task | undefined, seen: string[]): Task[] => {
    const parent = from?.parent === undefined || seen.includes(from.parent) ? undefined : taskOf(board, from.parent);
    return parent === undefined ? [] : [parent, ...climb(parent, [...seen, parent.id])];
  };
  return climb(taskOf(board, id), [id]);
};

// A step is skipped for a task of a type it isn't for, and a ticking step for a
// task with nothing to tick.
export const appliesTo = (step: Step, task: Task): boolean =>
  (step.for === undefined || step.for.includes(task.type)) && !(step.ticks === true && task.requirements.length === 0);

// Task ids are keys in the board's records (signals by task), where these
// names would read an object's built-ins instead of nothing.
const RESERVED_IDS = ["__proto__", "constructor", "prototype"];

const problemWith = (board: Board, { id, title, type, parent, refs = {}, requirements = [], atIso }: NewTask): Refusal | undefined => {
  const reqIds = requirements.map((requirement) => requirement.id);
  if (board.workflow.order.length === 0) return { code: "no-steps", reason: "the workflow has no steps to start a task at" };
  if (typeof id !== "string" || !/^[\w.-]+$/.test(id) || id.length > LIMITS.maxIdLength || RESERVED_IDS.includes(id)) return { code: "invalid", reason: `a task id is letters, digits, "_", "." or "-", up to ${LIMITS.maxIdLength} characters, and not ${RESERVED_IDS.join(", ")}` };
  if (taskOf(board, id)) return { code: "duplicate-id", reason: `there is a task ${id} already` };
  if (!isText(title) || title.length > LIMITS.maxTextLength) return { code: "invalid", reason: `a title is text of up to ${LIMITS.maxTextLength} characters` };
  if (!isText(type)) return { code: "invalid", reason: "a task has a type" };
  if (atIso !== undefined && Number.isNaN(Date.parse(atIso))) return { code: "invalid", reason: "a task is added at a time" };
  if (parent !== undefined && !taskOf(board, parent)) return { code: "unknown-parent", reason: `there is no task ${parent} to be a sub-task of` };
  if (parent !== undefined && ancestorsOf(board, parent).length >= MAX_SUBTASK_LEVELS) return { code: "too-deep", reason: `sub-tasks go at most ${MAX_SUBTASK_LEVELS} levels down, and ${parent} is already at level ${ancestorsOf(board, parent).length}` };
  if (new Set(reqIds).size !== reqIds.length) return { code: "invalid", reason: "requirement ids are used once each in a task" };
  if (requirements.some((requirement) => !isText(requirement.id) || !isText(requirement.text) || !isText(requirement.owner))) return { code: "invalid", reason: "a requirement has an id, text and owner" };
  const path = [title, ...Object.entries(refs).flat(), ...requirements.map((requirement) => requirement.text)].map(findMachinePath).find((found) => found !== undefined);
  if (path !== undefined) return { code: "machine-path", reason: `${path} is a path on one machine; say where it is in the project instead` };
  return undefined;
};

// The task starts at the workflow's first step.
export const addTask = (board: Board, input: NewTask): Change => {
  const problem = problemWith(board, input);
  if (problem) return { refused: problem };
  const { id, title, type, parent, refs = {}, requirements = [], atIso } = input;
  const task: Task = { id, title, type, ...(parent !== undefined && { parent }), refs, requirements, step: board.workflow.order[0]!, ...(atIso !== undefined && { addedAtIso: atIso }), tries: {}, history: [] };
  return { board: { ...board, tasks: [...board.tasks, task] } };
};
