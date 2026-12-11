import { DONE, INPUTS, type Workflow } from "./shapes";

const WORKFLOW_KEYS = ["steps", "facts", "setup", "unfinished"];
const STEP_KEYS = ["worker", "run", "wait", "model", "effort", "for", "instructions", "inputs", "next", "proof", "on_fail", "spinoff_to", "max_passes", "ticks", "needs", "lock", "deadline"];
const DOERS = ["worker", "run", "wait"];
const WORKER_KINDS = ["read", "edit"];
const MIN_PASSES = 1;
// What a worker step's model and effort may be: talos-shared's, copied here (a
// module imports nothing of talos's), and a talos-server test keeps the two the same.
export const MODEL_ALIASES = ["sonnet", "opus", "haiku", "fable"] as const;
export const FULL_MODEL_ID = /^claude-[a-z0-9-]+$/;
export const EFFORT_LEVELS = ["low", "medium", "high", "xhigh", "max"] as const;
const TEXT_KEYS = ["instructions", "run", "wait", "lock", "model", "effort"];
const LIST_KEYS = ["for", "proof", "needs", "inputs"];
const DURATION = /^([1-9]\d{0,5})(m|h|d)$/;
const UNIT_MS: Record<string, number> = { m: 60_000, h: 3_600_000, d: 86_400_000 };

// "30m", "4h" or "2d" in milliseconds; undefined for anything else.
export const durationMs = (text: unknown): number | undefined => {
  const match = typeof text === "string" ? DURATION.exec(text) : null;
  return match === null ? undefined : Number(match[1]) * UNIT_MS[match[2]!]!;
};

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const asList = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

const stepProblems = (name: string, step: unknown, names: string[]): string[] => {
  if (!isObject(step)) return [`${name}: must be an object`];
  const isStep = (target: unknown) => target === DONE || (typeof target === "string" && names.includes(target));
  const doers = DOERS.filter((key) => step[key] !== undefined);
  const targets = [...asList(step.next), ...[step.on_fail, step.spinoff_to].filter((target) => target !== undefined), ...asList(step.needs)];
  const hasBadWorker = step.worker !== undefined && !WORKER_KINDS.includes(step.worker as string);
  const deadlineProblem = step.deadline === undefined ? undefined : step.wait === undefined ? "only a wait step has a deadline" : durationMs(step.deadline) === undefined ? "deadline is minutes, hours or days, like 30m, 4h or 2d" : undefined;
  const hasBadPasses = step.max_passes !== undefined && !(typeof step.max_passes === "number" && step.max_passes >= MIN_PASSES);
  const notText = TEXT_KEYS.filter((key) => step[key] !== undefined && typeof step[key] !== "string");
  const notList = LIST_KEYS.filter((key) => step[key] !== undefined && !(Array.isArray(step[key]) && (step[key] as unknown[]).every((item) => typeof item === "string")));
  const hasBadModel = typeof step.model === "string" && !(MODEL_ALIASES as readonly string[]).includes(step.model) && !FULL_MODEL_ID.test(step.model);
  const hasBadEffort = typeof step.effort === "string" && !(EFFORT_LEVELS as readonly string[]).includes(step.effort);
  return [
    ...notText.map((key) => `${name}: ${key} must be text`),
    ...notList.map((key) => `${name}: ${key} must be a list of names`),
    ...(step.ticks !== undefined && typeof step.ticks !== "boolean" ? [`${name}: ticks is true or false`] : []),
    ...(hasBadModel ? [`${name}: model is ${MODEL_ALIASES.join(", ")} or a full model id (like claude-sonnet-5-5)`] : []),
    ...(hasBadEffort ? [`${name}: effort is ${EFFORT_LEVELS.join(", ")}`] : []),
    ...(doers.length === 1 ? [] : [`${name}: needs exactly one of ${DOERS.join(", ")} (has ${doers.length})`]),
    ...(hasBadWorker ? [`${name}: worker is one of ${WORKER_KINDS.join(", ")}`] : []),
    ...(asList(step.next).length > 0 ? [] : [`${name}: next must list at least one step`]),
    ...targets.filter((target) => !isStep(target)).map((target) => `${name}: no step called ${String(target)}`),
    ...Object.keys(step).filter((key) => !STEP_KEYS.includes(key)).map((key) => `${name}: unknown key ${key}`),
    ...asList(step.inputs).filter((input) => !INPUTS.includes(input as (typeof INPUTS)[number])).map((input) => `${name}: unknown input ${String(input)} (inputs: ${INPUTS.join(", ")})`),
    ...(hasBadPasses ? [`${name}: max_passes must be at least ${MIN_PASSES}`] : []),
    ...(deadlineProblem === undefined ? [] : [`${name}: ${deadlineProblem}`]),
  ];
};

const topProblems = (value: Record<string, unknown>): string[] => {
  const { facts, setup, unfinished } = value;
  const hasBadFacts = facts !== undefined && !(isObject(facts) && Object.values(facts).every((fact) => typeof fact === "string"));
  return [
    ...Object.keys(value).filter((key) => !WORKFLOW_KEYS.includes(key)).map((key) => `unknown key ${key}`),
    ...(hasBadFacts ? ["facts must be names with command strings"] : []),
    ...(setup !== undefined && typeof setup !== "string" ? ["setup must be a command string"] : []),
    ...(unfinished !== undefined && typeof unfinished !== "string" ? ["unfinished must be a command string"] : []),
  ];
};

// The workflow, or every problem in it. `duplicateKeys` are the repeated keys the
// caller's parser found (a parser hides them), each a name like "build: next".
export const readWorkflow = (value: unknown, duplicateKeys: string[] = []): Workflow | { problems: string[] } => {
  if (!isObject(value)) return { problems: ["a workflow must be an object with steps"] };
  const { steps } = value;
  const repeated = duplicateKeys.map((key) => `${key} appears twice`);
  if (!isObject(steps) || Object.keys(steps).length === 0) return { problems: [...repeated, "a workflow needs at least one step"] };
  const names = Object.keys(steps);
  const problems = [
    ...repeated,
    ...topProblems(value),
    ...Object.entries(steps).flatMap(([name, step]) => stepProblems(name, step, names)),
  ];
  return problems.length > 0 ? { problems } : { ...(value as Omit<Workflow, "order">), order: names };
};
