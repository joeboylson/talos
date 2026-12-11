// Boards on the server (docs/LOOP_PLAN.md, phase 2). Each belongs to one
// person: their sign-ins and their machines use it, and anyone else gets "No
// such board". Every change reads the board, works it out (board-work.ts) and
// saves it only onto the version it read (board-store.ts). Its managers'
// routes come with it (manager-routes.ts).
import type { BunRequest } from "bun";
import { BOARD_LIMITS, isIdentifierName, toIdentifierName, type Logger } from "talos-shared";
import { answerQuestion } from "./board-questions";
import { readHandBack, readNewTask, readScope, readStepAsked, readStepReport, readSuggestionRejected, readSuggestionShown, readTextField, readTicks, type Read } from "./board-requests";
import { answerResponse, createBoardStore, giveUnlessHeld, logAskedQuestions, onBoard, readKept, refusalResponse, reportKeepingQuestions, type FindMachine, type Kept, type KeptWork } from "./board-store";
import { createManagerRoutes } from "./manager-routes";
import {
  CLAIM_MS,
  acceptShownSuggestion,
  addBoardTask,
  giveTaskStep,
  handBackTaskStep,
  releaseTask,
  rejectShownSuggestion,
  reportTaskStep,
  settleBoard,
  signalTask,
  summaryOf,
  tickTask,
  viewOf,
  type Work,
} from "./board-work";
import type { BoardRecord, BoardsTable } from "./boards-table";
import { NO_STORE } from "./constants";
import type { MachinesTable } from "./machines-table";
import type { RequestChecks } from "./request-checks";
import { createBoard, nextFor, type Board } from "./talos-board";
import { readJsonBody } from "./utils/request";
import { readWorkflowYaml } from "./workflow-yaml";

// `talos boards add <name>` reads "add" as the action.
const RESERVED_BOARD_NAMES = ["add"];

const isRead = <T>(read: Read<T>): read is { value: T } => "value" in read;

export const createBoardRoutes = (
  boardsTable: BoardsTable,
  machinesTable: MachinesTable,
  checks: RequestChecks,
  findMachineForRequest: FindMachine,
  log: Logger,
  nowMs: () => number = Date.now,
) => {
  const store = createBoardStore(boardsTable, checks, findMachineForRequest, log, nowMs);
  const { nowIso, findCaller, findOwnBoard, changeKept, findBoardFor } = store;
  const readBoard = (record: BoardRecord): Board => readKept(record).board;
  type Found = Exclude<Awaited<ReturnType<typeof findBoardFor>>, Response>;

  const taskIdOf = (request: BunRequest): string => request.params.task ?? "";

  const list = async (request: BunRequest, clientAddress: string): Promise<Response> => {
    const caller = await findCaller(request, clientAddress);
    if (caller instanceof Response) return caller;
    const records = await store.listOwnBoards(caller.ownerPersonId);
    const summaries = records.map((record) => summaryOf(record.boardId, record.boardName, readBoard(record))).sort((a, b) => a.name.localeCompare(b.name));
    return Response.json(summaries, NO_STORE);
  };

  // shortcut: two creates with the same name at the same moment can both land;
  // keep names in their own conditional row if that ever matters.
  const create = async (request: BunRequest, clientAddress: string): Promise<Response> => {
    const caller = await findCaller(request, clientAddress);
    if (caller instanceof Response) return caller;
    const body = await readJsonBody(request);
    const name = readTextField(body, "name");
    if (!isRead(name) || !isIdentifierName(name.value) || RESERVED_BOARD_NAMES.includes(name.value)) {
      const suggested = isRead(name) ? toIdentifierName(name.value) : "my-board";
      return refusalResponse({ code: "invalid", reason: `a board's name is lowercase letters, numbers and dashes, like ${suggested}` });
    }
    const workflowText = readTextField(body, "workflow", BOARD_LIMITS.maxWorkflowBytes);
    if (!isRead(workflowText)) return refusalResponse({ code: "invalid", reason: workflowText.unreadable });
    const workflow = readWorkflowYaml(workflowText.value);
    if ("problems" in workflow) return refusalResponse({ code: "bad-workflow", reason: workflow.problems.join("; ") });
    if (await findOwnBoard(caller.ownerPersonId, name.value)) return refusalResponse({ code: "name-taken", reason: `there's a board called ${name.value} already` });

    const board = createBoard(workflow);
    const record: BoardRecord = { boardId: crypto.randomUUID(), boardName: name.value, ownerPersonId: caller.ownerPersonId, version: 1, boardJson: JSON.stringify(board), createdAtMs: nowMs() };
    if (!(await boardsTable.addBoard(record))) return refusalResponse({ code: "busy", reason: "try again" });
    log.event(`${caller.by} made board ${name.value}`);
    return Response.json(summaryOf(record.boardId, record.boardName, board), { status: 201, ...NO_STORE });
  };

  const show = async (request: BunRequest, clientAddress: string): Promise<Response> => {
    const found = await findBoardFor(request, clientAddress, "anyone");
    if (found instanceof Response) return found;
    const { record, caller } = found;
    const machineNames = Object.fromEntries((await machinesTable.listOwnMachines(caller.ownerPersonId)).map((machine) => [machine.machineId, machine.machineName]));
    const kept = readKept(record);
    return Response.json(viewOf(record.boardId, record.boardName, settleBoard(kept.board, nowIso()), machineNames, kept.questions), NO_STORE);
  };

  const next = async (request: BunRequest, clientAddress: string): Promise<Response> => {
    const found = await findBoardFor(request, clientAddress, "anyone");
    if (found instanceof Response) return found;
    const scope = readScope(await readJsonBody(request));
    if (!isRead(scope)) return refusalResponse({ code: "invalid", reason: scope.unreadable });
    return Response.json(nextFor(settleBoard(readBoard(found.record), nowIso()), scope.value), NO_STORE);
  };

  // A change that reads its input from the body first; a body it can't read
  // is turned down before the board is touched.
  const withBody =
    <In, Out>(who: "anyone" | "person" | "machine", readInput: (body: unknown) => Read<In>, work: (found: Found, input: In, taskId: string) => (board: Board, atIso: string) => Work<Out>, okStatus = 200) =>
    async (request: BunRequest, clientAddress: string): Promise<Response> => {
      const found = await findBoardFor(request, clientAddress, who);
      if (found instanceof Response) return found;
      const input = readInput(await readJsonBody(request));
      if (!isRead(input)) return refusalResponse({ code: "invalid", reason: input.unreadable });
      const answer = await changeKept(found.record, onBoard(work(found, input.value, taskIdOf(request))));
      return answerResponse(answer, okStatus);
    };

  // The same, for a change to the whole row.
  const withBodyKept =
    <In, Out>(who: "anyone" | "person" | "machine", readInput: (body: unknown) => Read<In>, work: (found: Found, input: In, taskId: string) => (kept: Kept, atIso: string) => KeptWork<Out>) =>
    async (request: BunRequest, clientAddress: string): Promise<Response> => {
      const found = await findBoardFor(request, clientAddress, who);
      if (found instanceof Response) return found;
      const input = readInput(await readJsonBody(request));
      if (!isRead(input)) return refusalResponse({ code: "invalid", reason: input.unreadable });
      return answerResponse(await changeKept(found.record, work(found, input.value, taskIdOf(request))));
    };

  // Logged once it's saved: the work inside changeKept may run again on a clash.
  const addTask = async (request: BunRequest, clientAddress: string): Promise<Response> => {
    const found = await findBoardFor(request, clientAddress, "anyone");
    if (found instanceof Response) return found;
    const task = readNewTask(await readJsonBody(request));
    if (!isRead(task)) return refusalResponse({ code: "invalid", reason: task.unreadable });
    const added = await changeKept(found.record, onBoard((board, atIso) => addBoardTask(board, task.value, atIso)));
    if ("ok" in added) log.event(`${found.caller.by} added task ${task.value.id} to board ${found.record.boardName}`);
    return answerResponse(added, 201);
  };

  // Approvals (a go-ahead, a release, a tick) come only from the owner signed
  // in on the page, never from a machine's key (docs/LOOP_PLAN.md, section 10).
  const signal = withBody("person", (body) => readTextField(body, "name"), ({ caller }, name, taskId) => (board, atIso) => signalTask(board, taskId, name, caller.by, atIso));

  const release = withBody("person", (body) => readTextField(body, "why"), ({ caller }, why, taskId) => (board, atIso) => releaseTask(board, taskId, caller.by, why, atIso));

  const tick = withBody("person", readTicks, ({ caller }, ticks, taskId) => (board, atIso) => tickTask(board, taskId, ticks, caller.by, atIso));

  const give = withBodyKept("machine", readStepAsked, ({ caller }, asked, taskId) => (kept, atIso) =>
    giveUnlessHeld(kept, taskId, (board) => giveTaskStep(board, taskId, caller.by, atIso, new Date(Date.parse(atIso) + CLAIM_MS).toISOString(), asked.facts)));

  const handBack = withBody("machine", readHandBack, ({ caller }, sent, taskId) => (board, atIso) => handBackTaskStep(board, taskId, caller.by, sent, atIso));

  // A report's questions are kept for the owner to answer on the page.
  const report = async (request: BunRequest, clientAddress: string): Promise<Response> => {
    const found = await findBoardFor(request, clientAddress, "machine");
    if (found instanceof Response) return found;
    const sent = readStepReport(await readJsonBody(request));
    if (!isRead(sent)) return refusalResponse({ code: "invalid", reason: sent.unreadable });
    const taskId = taskIdOf(request);
    const { by } = found.caller;
    const reported = await changeKept(found.record, (kept, atIso) => reportKeepingQuestions(kept, taskId, by, atIso, (board) => reportTaskStep(board, taskId, by, sent.value, atIso)));
    logAskedQuestions(log, reported, taskId, found.record.boardName);
    return answerResponse(reported);
  };

  // Only the owner, signed in, answers a question.
  const answer = async (request: BunRequest, clientAddress: string): Promise<Response> => {
    const found = await findBoardFor(request, clientAddress, "person");
    if (found instanceof Response) return found;
    const text = readTextField(await readJsonBody(request), "answer");
    if (!isRead(text)) return refusalResponse({ code: "invalid", reason: text.unreadable });
    const questionId = request.params.question ?? "";
    const answered = await changeKept(found.record, (kept): KeptWork<{ id: string }> => {
      const questions = answerQuestion(kept.questions, questionId, text.value, found.caller.by);
      return "refused" in questions ? { answer: questions } : { kept: { ...kept, questions }, answer: { ok: { id: questionId } } };
    });
    return answerResponse(answered);
  };

  // The waiting suggestion, accepted or rejected only by the owner, signed in.
  // Accepting adds its line to the step's instructions in the board's own
  // workflow, which the server keeps; a rejected one is remembered with why,
  // so it isn't proposed again.
  // Logged once it's saved: the work inside changeKept may run again on a clash.
  const acceptSuggestion = async (request: BunRequest, clientAddress: string): Promise<Response> => {
    const found = await findBoardFor(request, clientAddress, "person");
    if (found instanceof Response) return found;
    const shown = readSuggestionShown(await readJsonBody(request));
    if (!isRead(shown)) return refusalResponse({ code: "invalid", reason: shown.unreadable });
    const accepted = await changeKept(found.record, onBoard((board) => acceptShownSuggestion(board, shown.value)));
    if ("ok" in accepted) log.event(`${found.caller.by} accepted the suggestion for ${accepted.ok.step} on board ${found.record.boardName}`);
    return answerResponse(accepted);
  };

  const rejectSuggestion = async (request: BunRequest, clientAddress: string): Promise<Response> => {
    const found = await findBoardFor(request, clientAddress, "person");
    if (found instanceof Response) return found;
    const sent = readSuggestionRejected(await readJsonBody(request));
    if (!isRead(sent)) return refusalResponse({ code: "invalid", reason: sent.unreadable });
    const rejected = await changeKept(found.record, onBoard((board) => rejectShownSuggestion(board, sent.value, sent.value.why)));
    if ("ok" in rejected) log.event(`${found.caller.by} rejected the suggestion on board ${found.record.boardName}`);
    return answerResponse(rejected);
  };

  // Every board settled and saved if that changed it, so a wait past its
  // deadline is held (and its owner told) even when nobody touches the board.
  // shortcut: reads every board each sweep; sweep only boards with deadlines
  // (or keep the next deadline in its own column) once there are many.
  const sweepBoards = async (): Promise<void> => {
    const records = await boardsTable.listAllBoards();
    await Promise.all(records.map((record) => changeKept(record, () => ({ answer: { ok: null } }))));
  };

  return { list, create, show, next, addTask, signal, release, tick, give, handBack, report, answer, acceptSuggestion, rejectSuggestion, sweepBoards, managers: createManagerRoutes(store, log, nowMs) };
};

export type BoardRoutes = ReturnType<typeof createBoardRoutes>;
