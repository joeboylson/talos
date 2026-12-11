// The shapes talos-board's functions take and return. Only types, plus the few
// fixed words the shapes are built from.
import type { FhirTask } from "./fhir";

export const DONE = "done";

// What a step's briefing may hold; a step without `inputs` gets all of them.
export const INPUTS = ["requirements", "tasks", "refs", "history", "notes"] as const;
export type Input = (typeof INPUTS)[number];

// Workflow-defined, e.g. "task", "feature", "bug".
export type TaskType = string;
// "worker" and "person" are the two built in; any other string is a named role such as "product".
export type Owner = "worker" | "person" | (string & {});

export type Requirement = { id: string; text: string; owner: Owner; tickedBy?: string; tickedAt?: string; proof?: string };
export type Found = { title: string; details: string };
export type Visit = { step: string; atIso: string; move: string; note?: string; proof: Record<string, string>; sentBack?: true; spinoffs?: Found[]; followups?: Found[] };

export type Task = {
  id: string;
  title: string;
  type: TaskType;
  parent?: string;
  refs: Record<string, string>;
  requirements: Requirement[];
  step: string;
  after?: string;
  claim?: { by: string; assignment?: string; untilIso: string };
  heldBecause?: string;
  // When it was added and last released: a wait's deadline counts from the latest
  // of these and its arrival at the step.
  addedAtIso?: string;
  releasedAtIso?: string;
  tries: Record<string, number>;
  history: Visit[];
};

export type Note = { task: string; by: string; atIso: string; text: string };

// Exactly one of worker / run / wait. `run` is a command the caller runs; `wait`
// is the name of a signal the caller sends.
export type Step = {
  worker?: "read" | "edit";
  run?: string;
  wait?: string;
  model?: string;
  effort?: string;
  for?: TaskType[];
  instructions?: string;
  inputs?: Input[];
  next: string[];
  proof?: string[];
  on_fail?: string;
  spinoff_to?: string;
  max_passes?: number;
  ticks?: boolean;
  needs?: string[];
  lock?: string;
  // A wait step's longest wait, like "30m", "4h" or "2d": past it the task is held.
  deadline?: string;
};

// `order` is the steps in file order. `facts`, `setup` and `unfinished` are
// command strings the caller runs; the module only stores them.
export type Workflow = { steps: Record<string, Step>; order: string[]; facts?: Record<string, string>; setup?: string; unfinished?: string };

export type Suggestion = { step: string; problem: string; evidence: string[]; change: string; why: string; by: string; atIso: string };

export type Assignment = { task: string; step: string; fhir: FhirTask; isAccepted: boolean; rejectedBecause?: string };

export type Board = {
  workflow: Workflow;
  tasks: Task[];
  assignments: Assignment[];
  notes: Note[];
  // task id -> signals received
  signals: Record<string, string[]>;
  // A rejected one keeps why it was rejected as `rejectedBecause` (`why` is the suggestion's own).
  suggestions: { pending?: Suggestion; rejected: (Suggestion & { rejectedBecause: string })[]; accepted: Suggestion[] };
};

export type Refusal = { code: string; reason: string };
export type Change = { board: Board } | { refused: Refusal };
