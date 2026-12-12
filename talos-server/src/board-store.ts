// Reading and saving a board's row for the board and manager routes: who is
// asking, their own boards, and a change worked out on the newest version and
// saved only onto the version it read (a clash reads it again and redoes it).
import type { BunRequest } from "bun";
import { LIMITS, MANAGER_TOKEN_HEADER, forwardedQuestion, type BoardQuestion, type BoardRefusal, type Logger, type StepGiven } from "talos-shared";
import { keepQuestions, shippingHolds } from "./board-questions";
import { newlyHeld, settleBoard, type Answer, type Work, type reportTaskStep } from "./board-work";
import type { BoardRecord, BoardsTable } from "./boards-table";
import { NO_STORE } from "./constants";
import { TOO_MANY_KEY_FAILURES } from "./machine-routes";
import type { MachineRecord } from "./machines-table";
import type { ManagerRecord } from "./managers";
import type { RequestChecks } from "./request-checks";
import type { Board } from "./talos-board";
import { textResponse } from "./utils/request";

// Who is asking: a signed-in person, or one of their machines (by its key).
export type Caller = { ownerPersonId: string; by: string; machineId?: string };

export type FindMachine = (request: Request, clientAddress: string) => Promise<MachineRecord | null | "too-many-failures">;

// Everything on a board's row, read.
export type Kept = { board: Board; managers: ManagerRecord[]; questions: BoardQuestion[] };
export type KeptWork<T> = { kept?: Kept; answer: Answer<T> };

// Saves tried before a busy board is given up on.
const MAX_SAVE_TRIES = 5;

const NOT_FOUND_CODES = ["unknown-task", "unknown-board", "unknown-requirement", "unknown-manager", "unknown-question"];
const CONFLICT_CODES = ["claimed", "locked", "waiting", "held", "done", "assignment-open", "assignment-closed", "not-claimer", "not-held", "cannot-close", "duplicate-id", "not-claimed", "no-assignment", "busy", "name-taken", "answered", "not-running", "limit-reached", "suggestion-changed", "not-ticking"];
const FORBIDDEN_CODES = ["out-of-scope", "wrong-way", "not-you"];
const statusOf = (code: string): number => (NOT_FOUND_CODES.includes(code) ? 404 : CONFLICT_CODES.includes(code) ? 409 : FORBIDDEN_CODES.includes(code) ? 403 : 400);

export const refusalResponse = (refusal: BoardRefusal, status = statusOf(refusal.code)): Response => Response.json(refusal satisfies BoardRefusal, { status, ...NO_STORE });
export const answerResponse = <T>(answer: Answer<T>, okStatus = 200): Response => ("refused" in answer ? refusalResponse(answer.refused) : Response.json(answer.ok, { status: okStatus, ...NO_STORE }));
export const NO_SUCH_BOARD: BoardRefusal = { code: "unknown-board", reason: "No such board" };

export const readKept = (record: BoardRecord): Kept => ({
  board: JSON.parse(record.boardJson) as Board,
  managers: JSON.parse(record.managersJson ?? "[]") as ManagerRecord[],
  questions: JSON.parse(record.questionsJson ?? "[]") as BoardQuestion[],
});

// A board change as a change to the whole row (the board's managers and
// questions stay as they were).
export const onBoard =
  <T>(work: (board: Board, atIso: string) => Work<T>) =>
  (kept: Kept, atIso: string): KeptWork<T> => {
    const worked = work(kept.board, atIso);
    return { ...(worked.board !== undefined && { kept: { ...kept, board: worked.board } }), answer: worked.answer };
  };

// A step given out, unless a question that blocks shipping holds the task at its final step.
export const giveUnlessHeld = (kept: Kept, taskId: string, give: (board: Board) => Work<StepGiven>): KeptWork<StepGiven> => {
  const holds = shippingHolds(kept.board, kept.questions, taskId);
  if (holds.length > 0) return { answer: { refused: { code: "waiting", reason: `${taskId} is waiting: ${holds.join("; ")}` } } };
  const worked = give(kept.board);
  return { ...(worked.board !== undefined && { kept: { ...kept, board: worked.board } }), answer: worked.answer };
};

// A report's questions are kept for the owner (from: who asked), and go back
// with their ids, as a manager forwards them (forwardedQuestion).
export const reportKeepingQuestions = (kept: Kept, taskId: string, from: string, atIso: string, report: (board: Board) => ReturnType<typeof reportTaskStep>): KeptWork<{ step: string; questions: string[] }> => {
  const step = kept.board.tasks.find((task) => task.id === taskId)?.step ?? "";
  const worked = report(kept.board);
  const questions = "ok" in worked.answer ? worked.answer.ok.questions : [];
  const keptQuestions: BoardQuestion[] = keepQuestions(kept.questions, questions, { task: taskId, step, from, atIso });
  const asked = keptQuestions.slice(kept.questions.length).map((question) => forwardedQuestion(question, LIMITS.maxDecisionQuestionLength));
  const answer = "ok" in worked.answer ? { ok: { ...worked.answer.ok, questions: asked } } : worked.answer;
  return { kept: { ...kept, board: worked.board ?? kept.board, questions: keptQuestions }, answer };
};

// Logged once the report is saved, not inside the work, which a clash runs again.
export const logAskedQuestions = (log: Logger, answer: Answer<{ questions: string[] }>, taskId: string, boardName: string): void => {
  if ("ok" in answer && answer.ok.questions.length > 0) log.event(`questions from ${taskId} on board ${boardName}: ${answer.ok.questions.join(" | ")}`);
};

export const createBoardStore = (boardsTable: BoardsTable, checks: RequestChecks, findMachineForRequest: FindMachine, log: Logger, nowMs: () => number) => {
  const nowIso = () => new Date(nowMs()).toISOString();

  // A request with a key is a machine's; anything else needs a sign-in, from
  // talos's own page for anything that changes something. A manager's token
  // is good only on its own manager routes, so a manager can't add, release
  // or approve anything through the board's (`allowsManager`).
  const findCaller = async (request: Request, clientAddress: string, allowsManager = false): Promise<Caller | Response> => {
    if (!allowsManager && request.headers.has(MANAGER_TOKEN_HEADER)) {
      log.event(`refused a manager's call to ${new URL(request.url).pathname}: a manager uses only its own talos managers commands`);
      return textResponse("A manager uses only its own talos managers commands", 403);
    }
    if (request.headers.has("authorization")) {
      const machine = await findMachineForRequest(request, clientAddress);
      if (machine === "too-many-failures") return textResponse(TOO_MANY_KEY_FAILURES, 429);
      if (!machine) return textResponse("Unknown machine key", 401);
      return { ownerPersonId: machine.ownerPersonId, by: machine.machineId, machineId: machine.machineId };
    }
    const person = request.method === "GET" ? await checks.readSignedInPerson(request) : await checks.readTrustedPerson(request);
    return person ? { ownerPersonId: person.personId, by: person.displayName } : textResponse("Not signed in", 401);
  };

  const listOwnBoards = (ownerPersonId: string): Promise<BoardRecord[]> => boardsTable.listOwnBoards(ownerPersonId);
  const findOwnBoard = async (ownerPersonId: string, boardName: string): Promise<BoardRecord | null> =>
    (await listOwnBoards(ownerPersonId)).find((record) => record.boardName === boardName) ?? null;

  // shortcut: a notice is a log line; show it on the page once boards have
  // one (docs/LOOP_PLAN.md, phase 6).
  const noticeHolds = (record: BoardRecord, before: Board, after: Board): void =>
    newlyHeld(before, after).forEach((task) => log.event(`notice to ${record.ownerPersonId}: ${task.id} on board ${record.boardName} is held: ${task.heldBecause}`));

  // The change, on the newest version, saved only onto the version it read.
  // Each task it holds is a notice for the owner.
  const changeKept = async <T>(record: BoardRecord, work: (kept: Kept, atIso: string) => KeptWork<T>, tries = 1): Promise<Answer<T>> => {
    const atIso = nowIso();
    const before = readKept(record);
    const settled: Kept = { ...before, board: settleBoard(before.board, atIso) };
    const worked = work(settled, atIso);
    const after = worked.kept ?? settled;
    const changed: BoardRecord = {
      ...record,
      boardJson: JSON.stringify(settleBoard(after.board, atIso)),
      ...(after.managers.length > 0 || record.managersJson !== undefined ? { managersJson: JSON.stringify(after.managers) } : {}),
      ...(after.questions.length > 0 || record.questionsJson !== undefined ? { questionsJson: JSON.stringify(after.questions) } : {}),
    };
    const isSame = changed.boardJson === record.boardJson && changed.managersJson === record.managersJson && changed.questionsJson === record.questionsJson;
    if (isSame) return worked.answer;
    const saved = await boardsTable.saveBoard(changed, record.version);
    if (saved === "full") return { refused: { code: "board-full", reason: "the board is too big to save; start a new board for new tasks" } };
    if (saved === "saved") {
      noticeHolds(record, before.board, JSON.parse(changed.boardJson) as Board);
      return worked.answer;
    }
    const newest = await boardsTable.findBoard(record.boardId);
    if (!newest) return { refused: NO_SUCH_BOARD };
    if (tries >= MAX_SAVE_TRIES) return { refused: { code: "busy", reason: "the board kept changing under this request; try again" } };
    return changeKept(newest, work, tries + 1);
  };

  type FoundBoard = { caller: Caller; record: BoardRecord };
  const findBoardFor = async (request: BunRequest, clientAddress: string, who: "anyone" | "person" | "machine"): Promise<FoundBoard | Response> => {
    const caller = await findCaller(request, clientAddress);
    if (caller instanceof Response) return caller;
    if (who === "person" && caller.machineId !== undefined) return textResponse("Only a signed-in person can do that, on the page", 403);
    if (who === "machine" && caller.machineId === undefined) return textResponse("Only a machine takes and reports steps", 403);
    const record = await findOwnBoard(caller.ownerPersonId, request.params.board ?? "");
    return record ? { caller, record } : refusalResponse(NO_SUCH_BOARD);
  };

  return { nowIso, findCaller, listOwnBoards, findOwnBoard, changeKept, findBoardFor };
};

export type BoardStore = ReturnType<typeof createBoardStore>;
