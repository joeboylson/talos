// The boards and tasks commands: boards live on the server, and this machine
// lists them, adds tasks, sends signals, and takes and does a task's step.
import { homedir } from "node:os";
import { isAbsolute, relative } from "node:path";
import type { BoardHow, BoardSummary, BoardTaskView, BoardView, StepAsked, StepGiven, StepHandBack, StepReport, StepReported } from "talos-shared";
import { say, tell } from "../ask";
import { EXIT_CODES, cliError, formatTable, usageError, type Flags } from "../cli";
import type { BoardsCommand } from "../commands";
import { REAL_WORKER_DEPS, findWorkerPlace, recordEnded, runWorkerJob, summaryLine, WORKER_TIMEOUT_MS, type Place, type WorkersDeps } from "../workers";
import { callBoards, readServerLink, type ServerLink } from "./board-client";
import { runSandboxed, sandboxProblem } from "./sandbox";
import { gatherFacts, outputForBoard, runSetupOnce, stepEnvOf, type RunCommand } from "./step-commands";
import { readWorkerReport, workerMessage } from "./worker-report";

// The reference that says which of this machine's folders a task's steps run in.
export const FOLDER_REF = "folder";
// A worker stops this long before its claim runs out, so its report still counts.
const CLAIM_MARGIN_MS = 2 * 60_000;
const SHOWN_TITLE_CHARS = 60;

// A worker that didn't start because of this machine, not the task, costs the
// task no try when its claim goes back: no account had room, or no slot was free.
const FREE_WAIT_CAUSES = ["no-room", "busy"];
// Approvals come only from a signed-in person (docs/LOOP_PLAN.md, section 10).
const APPROVE_ON_PAGE = "only a signed-in person approves, on the page; talos can't approve from here yet";

// Passed in, so tests never run Claude Code or a real command.
export type BoardsDeps = WorkersDeps & {
  readLink: () => Promise<ServerLink>;
  runCommand: RunCommand;
};

export const REAL_BOARDS_DEPS: BoardsDeps = {
  ...REAL_WORKER_DEPS,
  readLink: readServerLink,
  runCommand: runSandboxed,
};

// "--ref name=value", any number of them.
export const readRefs = (typed: string[]): Record<string, string> =>
  Object.fromEntries(
    typed.map((ref) => {
      const at = ref.indexOf("=");
      if (at <= 0 || at === ref.length - 1) throw usageError(`--ref is <name>=<value>, like folder=website, not ${ref}`, "talos help tasks");
      return [ref.slice(0, at), ref.slice(at + 1)];
    }),
  );

const stateOf = (task: BoardTaskView): string =>
  task.heldBecause !== undefined ? `held: ${task.heldBecause}` : task.claimedBy !== undefined ? `claimed by ${task.claimedBy}` : task.waitingFor.length > 0 ? `waiting: ${task.waitingFor.join("; ")}` : task.how === "done" ? "-" : "ready";

const listBoards = async (link: ServerLink, flags: Flags): Promise<void> => {
  const boards = await callBoards<BoardSummary[]>(link, "GET", []);
  if (flags.json) return say(JSON.stringify(boards, null, 2));
  if (boards.length === 0) return tell("talos: no boards yet (talos boards add <name> --workflow <file>)");
  say(formatTable(["board", "tasks", "open"], boards.map(({ name, tasks, open }) => [name, String(tasks), String(open)]), process.stdout.isTTY === true));
};

const showBoard = async (link: ServerLink, boardName: string, flags: Flags): Promise<void> => {
  const view = await callBoards<BoardView>(link, "GET", [boardName]);
  if (flags.json) return say(JSON.stringify(view, null, 2));
  const isTerminal = process.stdout.isTTY === true;
  if (isTerminal) say(`steps: ${view.steps.map((step) => `${step.name} (${step.how})`).join(" -> ")}\n`);
  if (view.tasks.length === 0) return tell(`talos: no tasks on ${boardName} yet (talos tasks <task> add --board ${boardName} "<title>")`);
  const rows = view.tasks.map((task) => [task.id, task.step, task.how, stateOf(task), task.title.slice(0, SHOWN_TITLE_CHARS)]);
  say(formatTable(["task", "step", "how", "state", "title"], rows, isTerminal));
};

const addBoard = async (link: ServerLink, boardName: string, flags: Flags): Promise<void> => {
  if (flags.workflow === undefined) throw usageError("a board needs its workflow", `talos boards add ${boardName} --workflow <file>`);
  const file = Bun.file(flags.workflow);
  if (!(await file.exists())) throw cliError(`there's no file ${flags.workflow}`);
  const made = await callBoards<BoardSummary>(link, "POST", [], { name: boardName, workflow: await file.text() });
  say(made.name);
  tell(`talos: made board ${made.name} (talos boards ${made.name})`);
};

// --board, or the one board that has the task.
const findBoardOf = async (link: ServerLink, taskId: string, flags: Flags): Promise<string> => {
  if (flags.board !== undefined) return flags.board;
  const boards = await callBoards<BoardSummary[]>(link, "GET", []);
  const views = await Promise.all(boards.map((board) => callBoards<BoardView>(link, "GET", [board.name])));
  const having = views.filter((view) => view.tasks.some((task) => task.id === taskId)).map((view) => view.name);
  if (having.length === 0) throw cliError(`there's no task ${taskId} on your boards`, "talos boards");
  if (having.length > 1) throw usageError(`${taskId} is on more than one board (${having.join(", ")})`, `talos tasks ${taskId} ... --board <board>`);
  return having[0]!;
};

const addTask = async (link: ServerLink, taskId: string, title: string, flags: Flags): Promise<void> => {
  if (flags.board === undefined) throw usageError("say which board the task goes on", `talos tasks ${taskId} add --board <board> "${title}"`);
  const refs = readRefs(flags.refs);
  const body = { id: taskId, title, ...(flags.type !== undefined && { type: flags.type }), ...(flags.parent !== undefined && { parent: flags.parent }), ...(flags.refs.length > 0 && { refs }) };
  const added = await callBoards<{ id: string; step: string }>(link, "POST", [flags.board, "tasks"], body);
  say(added.id);
  tell(`talos: added ${added.id} to ${flags.board}, at ${added.step} (talos boards ${flags.board})`);
};

export const isInsideFolder = (folder: string, path: string): boolean => {
  const fromFolder = relative(folder, path);
  return fromFolder === "" || (!fromFolder.startsWith("..") && !isAbsolute(fromFolder));
};

// What a machine needs to take a task's step: where it is on its board, and
// the workflow's commands it runs first.
export type StepPlan = { boardId: string; taskId: string; how: BoardHow; refs: Record<string, string>; setup?: string; facts?: Record<string, string> };

// How the step goes to and from the server: the board's own routes for a
// machine, or a manager's (which check its scope and way of working).
export type StepCalls = {
  give: (asked: StepAsked) => Promise<StepGiven>;
  report: (body: StepReport) => Promise<StepReported>;
  handBack: (body: StepHandBack) => Promise<unknown>;
  // What to say about each question in the report (as the server wrote it,
  // with its id); for the board's owner, by default.
  questionLine?: (question: string) => string;
};

const boardStepCalls = (link: ServerLink, boardName: string, taskId: string): StepCalls => ({
  give: (asked) => callBoards<StepGiven>(link, "POST", [boardName, "tasks", taskId, "give"], asked),
  report: (body) => callBoards<StepReported>(link, "POST", [boardName, "tasks", taskId, "report"], body),
  handBack: (body) => callBoards(link, "POST", [boardName, "tasks", taskId, "hand-back"], body),
});

const reportStep = async (calls: StepCalls, taskId: string, body: StepReport): Promise<void> => {
  const reported = await calls.report(body);
  const questionLine = calls.questionLine ?? ((question: string) => `talos: question for the board's owner: ${question}`);
  reported.questions.forEach((question) => tell(questionLine(question)));
  say(`${taskId}\t${reported.step}`);
  tell(`talos: ${taskId} is at ${reported.step} now`);
};

const doWorkerStep = async (calls: StepCalls, given: Extract<StepGiven, { kind: "worker" }>, folderName: string, flags: Flags, deps: BoardsDeps): Promise<void> => {
  const leftMs = Date.parse(given.untilIso) - Date.now() - CLAIM_MARGIN_MS;
  const job = {
    typedFolder: folderName,
    readMessage: async () => workerMessage(given.briefing, given.assignment),
    can: given.can,
    timeoutMs: Math.max(1000, Math.min(WORKER_TIMEOUT_MS, leftMs)),
    ...(given.model !== undefined && { model: given.model }),
    ...(given.effort !== undefined && { effort: given.effort }),
    ...(flags.confirmEdit !== undefined && { confirmEdit: flags.confirmEdit }),
  };
  const ran = await runWorkerJob(job, deps).catch(async (error: unknown) => {
    await calls.handBack({ why: "the worker didn't start", countsAsTry: false });
    throw error;
  });
  await recordEnded(ran);
  tell(summaryLine(ran.report, ran.note));
  // A worker that never started gives its claim back at once, so the task
  // doesn't sit claimed for nothing.
  if (ran.report.outcome === "not-started") {
    process.exitCode = EXIT_CODES.failed;
    const countsAsTry = !FREE_WAIT_CAUSES.includes(ran.report.cause ?? "");
    await calls.handBack({ why: `the worker didn't start (${ran.report.cause ?? "unknown"})`, countsAsTry });
    return tell(`talos: ${given.task}'s step wasn't done; it's back on the board${countsAsTry ? "" : ", with no try counted"}`);
  }
  await reportStep(calls, given.task, { report: readWorkerReport(ran.report, given.assignment, new Date().toISOString()) });
};

const doCommandStep = async (calls: StepCalls, given: Extract<StepGiven, { kind: "run" }>, folder: string, deps: BoardsDeps): Promise<void> => {
  const leftMs = Date.parse(given.untilIso) - Date.now() - CLAIM_MARGIN_MS;
  tell(`talos: running ${given.command} for ${given.task}`);
  const ran = await deps.runCommand(given.command, folder, Math.max(1000, leftMs), { env: stepEnvOf(given.task, given.refs) }).catch(async (error: unknown) => {
    await calls.handBack({ why: "the command didn't start", countsAsTry: false });
    throw error;
  });
  const passed = ran.exitCode === 0;
  if (!passed) process.exitCode = EXIT_CODES.failed;
  await reportStep(calls, given.task, { passed, output: outputForBoard(ran.output, folder, homedir()) });
};

export type Prepared = { place: Place; facts: Record<string, string> };

// Where the task's steps run on this machine, after the workflow's setup, with
// the facts for a worker's briefing. All of it comes before the step is taken,
// so a machine that can't work it never holds the claim.
// shortcut: a setup that fails doesn't count toward holding the task; count
// it once managers take steps in a loop (docs/LOOP_PLAN.md, phase 4).
export const prepareStep = async (plan: StepPlan, deps: BoardsDeps): Promise<Prepared> => {
  const { taskId } = plan;
  const folderName = plan.refs[FOLDER_REF];
  if (folderName === undefined) throw cliError(`${taskId} has no ${FOLDER_REF} reference, so this machine can't tell which folder to work in; add tasks with --ref ${FOLDER_REF}=<folder>`, "talos folders");
  const place = await findWorkerPlace(folderName);
  if ("problem" in place) throw cliError(`${taskId}'s folder ${folderName}: ${place.problem}`, "talos folders");
  const isWorker = plan.how.startsWith("worker-");
  const facts = isWorker ? (plan.facts ?? {}) : {};
  const runsCommands = plan.how === "run" || plan.setup !== undefined || Object.keys(facts).length > 0;
  const noSandbox = runsCommands ? sandboxProblem() : null;
  if (noSandbox !== null) throw cliError(noSandbox);
  const taskEnv = stepEnvOf(taskId, plan.refs);
  if (plan.setup !== undefined) {
    const setUp = await runSetupOnce(plan.boardId, taskId, plan.setup, place.path, deps.runCommand, taskEnv);
    if (setUp !== null && setUp.exitCode !== 0) throw cliError(`${taskId}'s setup failed (exit code ${setUp.exitCode}): ${outputForBoard(setUp.output, place.path, homedir())}`);
  }
  return { place, facts: await gatherFacts(facts, place.path, homedir(), deps.runCommand, taskEnv) };
};

// Takes the step (through `calls`) and does it here: a worker's step with a
// worker, a command step with its command; a wait is only described.
// `editsConfirmedIn`: a folder a person already let workers edit in (a
// manager's, when it was started), so an edit worker inside it needs no more.
export const doStep = async (plan: StepPlan, calls: StepCalls, flags: Flags, deps: BoardsDeps, editsConfirmedIn?: string): Promise<void> => {
  const { place, facts } = await prepareStep(plan, deps);
  const given = await calls.give({ facts });
  if (given.kind === "wait") return tell(`talos: ${plan.taskId} waits at ${given.step}: ${given.waitingFor.join("; ")}`);
  if (given.kind === "run") return doCommandStep(calls, given, place.path, deps);
  const isConfirmed = editsConfirmedIn !== undefined && isInsideFolder(editsConfirmedIn, place.path);
  return doWorkerStep(calls, given, place.folderName, isConfirmed ? { ...flags, confirmEdit: place.path } : flags, deps);
};

const takeStep = async (link: ServerLink, taskId: string, flags: Flags, deps: BoardsDeps): Promise<void> => {
  const boardName = await findBoardOf(link, taskId, flags);
  const view = await callBoards<BoardView>(link, "GET", [boardName]);
  const task = view.tasks.find((each) => each.id === taskId);
  if (task === undefined) throw cliError(`there's no task ${taskId} on ${boardName}`, `talos boards ${boardName}`);
  if (task.how === "done") return tell(`talos: ${taskId} is done`);
  if (task.how === "wait") return tell(`talos: ${taskId} waits at ${task.step}: ${task.waitingFor.join("; ") || "nothing now"} (a signed-in person signals it on the page)`);
  // Nothing runs for a step that can't be taken now.
  const isReady = task.heldBecause === undefined && task.claimedBy === undefined && task.waitingFor.length === 0;
  if (!isReady) throw cliError(`${taskId} can't be taken now (${stateOf(task)})`, `talos boards ${boardName}`);
  const plan: StepPlan = { boardId: view.id, taskId, how: task.how, refs: task.refs, ...(view.setup !== undefined && { setup: view.setup }), ...(view.facts !== undefined && { facts: view.facts }) };
  return doStep(plan, boardStepCalls(link, boardName, taskId), flags, deps);
};

export const runBoardsCommand = async (command: BoardsCommand, flags: Flags, deps: BoardsDeps = REAL_BOARDS_DEPS): Promise<void> => {
  if (command.name === "tasks-signal" || command.name === "tasks-release") throw cliError(APPROVE_ON_PAGE);
  const link = await deps.readLink();
  if (command.name === "boards-list") return listBoards(link, flags);
  if (command.name === "boards-show") return showBoard(link, command.boardName, flags);
  if (command.name === "boards-add") return addBoard(link, command.boardName, flags);
  if (command.name === "tasks-add") return addTask(link, command.taskId, command.title, flags);
  const boardName = await findBoardOf(link, command.taskId, flags);
  return takeStep(link, command.taskId, { ...flags, board: boardName }, deps);
};
