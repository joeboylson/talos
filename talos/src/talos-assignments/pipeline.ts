// A pipeline: the steps a task goes through, in order. Each step can be mapped
// to one of the three task statuses, says what a task needs to come in, and
// has rules for whoever works on it there (people or agents).
export const TASK_STATUSES = ["todo", "in-progress", "done"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

// isWorked: someone is given each task in this step. A step like a backlog or
// "complete" only holds tasks. A finished report from this step needs at
// least one check (needsChecks) or a review's decision (needsDecision).
export type Step = { name: string; status: TaskStatus; needs: string; rules: string; isWorked: boolean; needsChecks: boolean; needsDecision: boolean };
export type Pipeline = { steps: Step[] };

const isText = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";

// The pipeline, or why it can't be one: every step named once, with a status
// and words for what it needs and its rules.
export const readPipeline = (value: unknown): Pipeline | { problem: string } => {
  const steps: unknown = typeof value === "object" && value !== null ? Reflect.get(value, "steps") : undefined;
  if (!Array.isArray(steps) || steps.length === 0) return { problem: "a pipeline needs a list of steps" };
  const read = steps.map((step: unknown, index): Step | string => {
    if (typeof step !== "object" || step === null) return `step ${index + 1} isn't an object`;
    const { name, status, needs, rules, isWorked, needsChecks, needsDecision } = step as Record<string, unknown>;
    if (!isText(name)) return `step ${index + 1} needs a name`;
    if (!TASK_STATUSES.includes(status as TaskStatus)) return `${name}'s status is one of ${TASK_STATUSES.join(", ")}`;
    if (!isText(needs) || !isText(rules)) return `${name} needs words for what it needs and its rules`;
    return { name, status: status as TaskStatus, needs, rules, isWorked: isWorked === true, needsChecks: needsChecks === true, needsDecision: needsDecision === true };
  });
  const problem = read.find((step): step is string => typeof step === "string");
  if (problem) return { problem };
  const names = (read as Step[]).map(({ name }) => name);
  const repeated = names.find((name, index) => names.indexOf(name) !== index);
  return repeated ? { problem: `two steps are called ${repeated}` } : { steps: read as Step[] };
};

export const findStep = (pipeline: Pipeline, name: string): Step | undefined => pipeline.steps.find((step) => step.name === name);
export const stepAfter = (pipeline: Pipeline, name: string): Step | undefined => pipeline.steps[pipeline.steps.findIndex((step) => step.name === name) + 1];
