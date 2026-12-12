// What the server and talos say to each other about boards (docs/LOOP_PLAN.md,
// phase 2): the board lives on the server, and machines take its steps.

// How a task's step is done, as the server tells a machine or a person.
export type BoardHow = "worker-read" | "worker-edit" | "run" | "wait" | "skipped" | "done" | "unknown";

// `held`: open tasks stopped for a person. `hasSuggestion`: one waits for a person.
export type BoardSummary = { id: string; name: string; tasks: number; open: number; held: number; hasSuggestion: boolean };

export type BoardRequirementView = { id: string; text: string; owner: string; isTicked: boolean };

export type BoardTaskView = {
  id: string;
  title: string;
  type: string;
  step: string;
  how: BoardHow;
  parent?: string;
  refs: Record<string, string>;
  requirements: BoardRequirementView[];
  // Empty: it can go.
  waitingFor: string[];
  heldBecause?: string;
  claimedBy?: string;
  // Oldest first. Notes are a person's or the board's own, such as why a hold was released.
  history: BoardVisitView[];
  notes: BoardNoteView[];
};

// One move: from `step` to `move`, with what was found on the way (titles only).
export type BoardVisitView = { step: string; move: string; atIso: string; note?: string; isSentBack?: true; spinoffs: string[]; followups: string[] };
export type BoardNoteView = { by: string; atIso: string; text: string };

// `signal`: what a wait step waits for, which a person sends from the page.
export type BoardStepView = { name: string; how: BoardHow; next: string[]; signal?: string };

// `setup` and `facts` are the workflow's commands a machine runs (in a
// sandbox) before a step: setup once per task, facts for a worker's briefing.
// `questions`: the ones nobody has answered yet, for the page. `suggestion`:
// the one waiting for a person to accept or reject.
export type BoardView = { id: string; name: string; steps: BoardStepView[]; tasks: BoardTaskView[]; questions: BoardQuestion[]; suggestion?: BoardSuggestion; setup?: string; facts?: Record<string, string> };

// Asking for a task's step: the facts this machine gathered for its briefing.
export type StepAsked = { facts?: Record<string, string> };

// A step given to a machine. A wait step is given to nobody: the machine is
// told what it waits for, and nothing is claimed.
export type StepGiven =
  | { kind: "worker"; task: string; step: string; can: "read" | "edit"; model?: string; effort?: string; refs: Record<string, string>; briefing: string; assignment: unknown; untilIso: string }
  | { kind: "run"; task: string; step: string; command: string; refs: Record<string, string>; untilIso: string }
  | { kind: "wait"; task: string; step: string; waitingFor: string[] };

// A worker step's report is its FHIR Task; a command step's is pass or fail and
// the end of its output.
export type StepReport = { report: unknown } | { passed: boolean; output: string };

// A claim given back without a report, because this machine can't do the
// step. `countsAsTry` false is a free wait (no account had room): no try counted.
export type StepHandBack = { why: string; countsAsTry: boolean };

// Where the task is after the report, and the questions in it for a person.
export type StepReported = { step: string; questions: string[] };

// Every refusal's body: the board's own code and what to fix.
export type BoardRefusal = { code: string; reason: string };

// A question from a report (a worker's or a manager's own), kept for the
// board's owner to answer on the page. One that blocks shipping holds its
// task's final step until it's answered.
export type BoardQuestion = { id: string; task: string; step: string; from: string; text: string; blocksShipping: boolean; atIso: string; answer?: string; answeredBy?: string };
// A question whose text starts with this blocks shipping (the mark is taken off).
export const BLOCKS_SHIPPING_MARK = /^blocks shipping:\s*/i;

// A board question a running manager forwards to its owner as a decision: its
// id, then its text, cut to fit a decision. The owner's answer on the page
// answers the board's question too, when the decision still says this.
export const forwardedQuestion = ({ id, text, blocksShipping }: Pick<BoardQuestion, "id" | "text" | "blocksShipping">, maxLength: number): string =>
  `${id}: ${blocksShipping ? "blocks shipping: " : ""}${text}`.replace(/\s+/g, " ").trim().slice(0, maxLength);
export const FORWARDED_QUESTION_ID = /^(q\d+): /;

// One proposed change to a step's instructions (docs/LOOP_PLAN.md, phase 5):
// a new last line, `change`.
export type BoardSuggestion = { step: string; problem: string; evidence: string[]; change: string; why: string; by: string; atIso: string };
// What a manager sends: the board fills in who (it) and when.
export type SuggestionSent = Pick<BoardSuggestion, "step" | "problem" | "evidence" | "change" | "why">;
// The single most corrected step, when one is corrected often enough to be
// worth a suggestion, and whether one is waiting already (then none is sent).
export type ManagerTune = {
  candidate: { step: string; corrections: number; byKind: Record<string, number>; recentReasons: string[]; instructionsNow?: string; rejectedBefore: { change: string; rejectedBecause: string }[] } | null;
  pending: BoardSuggestion | null;
};

// A manager's share of its board (docs/LOOP_PLAN.md, phase 4): every part given must match, none is the whole board.
export type ManagerScope = { tasks?: string[]; children?: boolean; steps?: string[]; types?: string[] };
// `usage` is a percent of the manager's account's usage limits.
export type ManagerLimits = { steps?: number; hours?: number; usage?: number };
// `workers` false: the manager does worker steps itself (claim and report),
// except the steps in `except`, which still go to a worker (so a review stays
// independent). `prompt`: its first message, with {name}, {board}, {scope}
// and {how} filled in; talos's own when it's not given.
export type ManagerSettings = { name: string; board: string; scope: ManagerScope; workers: boolean; except: string[]; limits: ManagerLimits; prompt?: string };
// `sessionId`: the talos session it runs as, while it runs.
export type ManagerView = ManagerSettings & { isRunning: boolean; startedAt?: string; sessionId?: string; stepsDone: number; refusals: number };
// What `start` hands the machine that runs the manager: its settings and the
// token it proves who it is with, which the server keeps only as a hash.
export type ManagerStarted = { settings: ManagerSettings; token: string };
// Sent with the machine's key on every manager call.
export const MANAGER_TOKEN_HEADER = "x-talos-manager-token";

// How a manager moves a task's step: `step` (a worker or the board does it),
// `claim` (it does the worker's step itself), or `none` (a wait: only a
// signed-in person moves it).
export type ManagerWay = "step" | "claim" | "none";
export type ManagerTask = { id: string; title: string; type: string; step: string; how: BoardHow; way: ManagerWay; refs: Record<string, string>; waitingFor: string[]; heldBecause?: string; claimedBy?: string };
// A manager's whole view of its work: its settings, what the board's machine
// runs before a step, and the open tasks in its scope.
export type ManagerNext = { settings: ManagerSettings; boardId: string; setup?: string; facts?: Record<string, string>; tasks: ManagerTask[] };

export const MANAGER_LIMITS = {
  maxPromptChars: 8000,
  maxSteps: 1000,
  maxHours: 24,
  // Hours a manager runs when it's given no limit.
  defaultHours: 4,
} as const;

export const BOARD_LIMITS = {
  maxWorkflowBytes: 32 * 1024,
  maxRefs: 20,
  maxRequirements: 50,
  maxScopeItems: 100,
  // A command step's output kept as its proof: the end of it.
  maxStepOutputChars: 300,
  // A fact's output in a briefing: the end of it.
  maxFactChars: 4000,
  maxFacts: 20,
} as const;

// What a worker's model and effort may be (`talos workers start --model/--effort`
// and a workflow step's model and effort): one of Claude Code's aliases or a full
// model id, and its effort levels. talos-board keeps a copy, which a test keeps the same.
export const MODEL_ALIASES = ["sonnet", "opus", "haiku", "fable"] as const;
export const FULL_MODEL_ID = /^claude-[a-z0-9-]+$/;
export const EFFORT_LEVELS = ["low", "medium", "high", "xhigh", "max"] as const;

// What the page sends to accept or reject the waiting suggestion: the one it
// showed, so a suggestion that changed since isn't decided unseen.
export type SuggestionShown = Pick<BoardSuggestion, "atIso" | "change">;
export type SuggestionRejected = SuggestionShown & { why: string };

// Where a finished task is: talos-board's own DONE, which a talos test keeps the same.
export const DONE_STEP = "done";
// The owner of a requirement only a worker ticks, in its report: talos-board's
// built-in "worker" owner, which a talos test keeps the same.
export const WORKER_OWNER = "worker";
