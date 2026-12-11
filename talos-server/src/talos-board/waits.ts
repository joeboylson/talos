import { DONE } from "./shapes";
import type { Board, Requirement, Task } from "./shapes";
import { appliesTo, childrenOf, taskOf } from "./tasks";

const isOpen = (task: Task): boolean => task.step !== DONE;
const isTicked = (requirement: Requirement): boolean => requirement.tickedBy !== undefined;

const openSubTasks = (board: Board, task: Task): string[] =>
  childrenOf(board, task.id).filter(isOpen).map((child) => `sub-task ${child.id} is not done`);

// Siblings go in the order they were added. Once a task has been visited the
// order has done its job, so a task sent back doesn't wait on its siblings again.
const earlierSiblings = (board: Board, task: Task): string[] => {
  if (task.parent === undefined || task.history.length > 0) return [];
  const siblings = childrenOf(board, task.parent);
  return siblings
    .slice(0, siblings.findIndex((other) => other.id === task.id))
    .filter(isOpen)
    .map((sibling) => `earlier sibling ${sibling.id} is not done`);
};

const afterTask = (board: Board, task: Task): string[] => {
  const before = task.after === undefined ? undefined : taskOf(board, task.after);
  return before !== undefined && isOpen(before) ? [`task ${before.id} is not done`] : [];
};

// A wait step that isn't for this task is skipped, so there is nothing to wait for.
const missingSignal = (board: Board, task: Task): string[] => {
  const step = board.workflow.steps[task.step];
  const signal = step?.wait;
  return step !== undefined && signal !== undefined && appliesTo(step, task) && !(board.signals[task.id] ?? []).includes(signal) ? [`signal ${signal} has not arrived`] : [];
};

// Only people can tick what's left, so a worker has nothing to do until they do.
const unticked = (board: Board, task: Task): Requirement[] =>
  board.workflow.steps[task.step]?.ticks === true ? task.requirements.filter((requirement) => !isTicked(requirement)) : [];

const waitingForPeople = (board: Board, task: Task): string[] => {
  const left = unticked(board, task);
  return left.length > 0 && left.every((requirement) => requirement.owner !== "worker")
    ? left.map((requirement) => `${requirement.owner} has not ticked ${requirement.id}`)
    : [];
};

const waitingForOthers = (board: Board, task: Task): string[] => [...openSubTasks(board, task), ...earlierSiblings(board, task), ...afterTask(board, task), ...missingSignal(board, task)];

// What keeps a task from being picked up; empty means it can go.
export const waitingFor = (board: Board, taskId: string): string[] => {
  const task = taskOf(board, taskId);
  return task === undefined || !isOpen(task) ? [] : [...waitingForOthers(board, task), ...waitingForPeople(board, task)];
};

// The same without the people's unticked requirements: what is left in a person's
// way when they answer, since their answer is what the people's wait is for.
export const waitingForBesidesPeople = (board: Board, taskId: string): string[] => {
  const task = taskOf(board, taskId);
  return task === undefined || !isOpen(task) ? [] : waitingForOthers(board, task);
};

// The last step that ticks, which is where a task goes back to when a requirement
// turns up after it.
export const tickingStep = (board: Board): string | undefined =>
  board.workflow.order.reduce<string | undefined>((last, name) => (board.workflow.steps[name]?.ticks === true ? name : last), undefined);

// Worker requirements still unticked once the task is past the ticking step
// (e.g. one added after it): the task has to go back to be ticked. A task that
// is done has nowhere to go back from, so it has none.
export const lateRequirements = (board: Board, taskId: string): Requirement[] => {
  const task = taskOf(board, taskId);
  if (task === undefined || !isOpen(task)) return [];
  const { order, steps } = board.workflow;
  const lastTicking = order.reduce((last, name, index) => (steps[name]?.ticks === true ? index : last), -1);
  const isPast = lastTicking >= 0 && order.indexOf(task.step) > lastTicking;
  return isPast ? task.requirements.filter((requirement) => requirement.owner === "worker" && !isTicked(requirement)) : [];
};
