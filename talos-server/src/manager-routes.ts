// Managers' routes (docs/LOOP_PLAN.md, phase 4). A person or the owner's
// machine adds, starts and stops a manager. The manager itself calls only its
// own routes, with the machine's key and the token talos gave it at start:
// the server finds the manager from the token, never from what it says it is,
// and refuses (and logs, and counts) anything outside its scope or done the
// wrong way.
import type { BunRequest } from "bun";
import { FORWARDED_QUESTION_ID, LIMITS, MANAGER_TOKEN_HEADER, forwardedQuestion, isIdentifierName, type Logger, type ManagerStarted, type ManagerTune, type ManagerView, type StepGiven, type StepReported } from "talos-shared";
import { answerQuestion, shippingHolds } from "./board-questions";
import { readHandBack, readStepAsked, readStepReport, readSuggestionSent, readTextField, type Read } from "./board-requests";
import { answerResponse, giveUnlessHeld, logAskedQuestions, readKept, refusalResponse, reportKeepingQuestions, type BoardStore, type Caller, type Kept, type KeptWork } from "./board-store";
import { CLAIM_MS, giveTaskStep, handBackTaskStep, reportTaskStep, settleBoard, type Answer } from "./board-work";
import type { BoardRecord } from "./boards-table";
import { NO_STORE } from "./constants";
import { managerClaimer, managerNext, managerRefusal, newManager, readManagerSettings, settingsOf, unknownSteps, viewOfManager, withManager, type ManagerAction, type ManagerRecord } from "./managers";
import { suggest, topCandidate } from "./talos-board";
import { hashSecret } from "./utils/crypto";
import { readJsonBody, textResponse } from "./utils/request";

const TOKEN_BYTES = 32;

type Found = { caller: Caller; record: BoardRecord; manager: ManagerRecord };

const isRead = <T>(read: Read<T>): read is { value: T } => "value" in read;
const makeToken = (): string => Buffer.from(crypto.getRandomValues(new Uint8Array(TOKEN_BYTES))).toString("base64url");

export const createManagerRoutes = (store: BoardStore, log: Logger, nowMs: () => number = Date.now) => {
  const { findCaller, listOwnBoards, findOwnBoard, changeKept } = store;

  const findAll = async (ownerPersonId: string): Promise<{ record: BoardRecord; manager: ManagerRecord }[]> =>
    (await listOwnBoards(ownerPersonId)).flatMap((record) => readKept(record).managers.map((manager) => ({ record, manager })));

  const findByName = async (ownerPersonId: string, name: string) => (await findAll(ownerPersonId)).find(({ manager }) => manager.name === name);

  // A change to one manager's record, on the newest version of its board.
  const changeManager = <T>(record: BoardRecord, name: string, work: (manager: ManagerRecord, kept: Kept, atIso: string) => KeptWork<T>) =>
    changeKept(record, (kept, atIso): KeptWork<T> => {
      const manager = kept.managers.find((each) => each.name === name);
      return manager === undefined ? { answer: { refused: { code: "unknown-manager", reason: `there's no manager ${name}` } } } : work(manager, kept, atIso);
    });

  const list = async (request: BunRequest, clientAddress: string): Promise<Response> => {
    const caller = await findCaller(request, clientAddress);
    if (caller instanceof Response) return caller;
    const views: ManagerView[] = (await findAll(caller.ownerPersonId)).map(({ record, manager }) => viewOfManager(manager, record.boardName));
    return Response.json(views.sort((a, b) => a.name.localeCompare(b.name)), NO_STORE);
  };

  // shortcut: two adds of one name on two boards at the same moment can both
  // land; keep names in their own conditional row if that ever matters.
  const add = async (request: BunRequest, clientAddress: string): Promise<Response> => {
    const caller = await findCaller(request, clientAddress);
    if (caller instanceof Response) return caller;
    const settings = readManagerSettings(await readJsonBody(request));
    if (!isRead(settings)) return refusalResponse({ code: "invalid", reason: settings.unreadable });
    const record = await findOwnBoard(caller.ownerPersonId, settings.value.board);
    if (!record) return refusalResponse({ code: "unknown-board", reason: "No such board" });
    if (await findByName(caller.ownerPersonId, settings.value.name)) return refusalResponse({ code: "name-taken", reason: `there's a manager called ${settings.value.name} already` });
    const unknown = unknownSteps(readKept(record).board, settings.value);
    if (unknown.length > 0) return refusalResponse({ code: "invalid", reason: `${settings.value.board}'s workflow has no step ${unknown.join(", ")}` });
    const manager = newManager(settings.value);
    const added = await changeKept(record, (kept): KeptWork<ManagerView> => {
      if (kept.managers.some((each) => each.name === manager.name)) return { answer: { refused: { code: "name-taken", reason: `there's a manager called ${manager.name} already` } } };
      return { kept: { ...kept, managers: [...kept.managers, manager] }, answer: { ok: viewOfManager(manager, record.boardName) } };
    });
    if ("ok" in added) log.event(`${caller.by} added manager ${manager.name} to board ${record.boardName}`);
    return answerResponse(added, 201);
  };

  const findNamed = async (request: BunRequest, clientAddress: string): Promise<Found | Response> => {
    const caller = await findCaller(request, clientAddress);
    if (caller instanceof Response) return caller;
    const found = await findByName(caller.ownerPersonId, request.params.manager ?? "");
    return found ? { caller, ...found } : refusalResponse({ code: "unknown-manager", reason: `there's no manager ${request.params.manager ?? ""}` });
  };

  // Only a machine starts one, since it runs it, as the talos session it
  // names. Its token goes back once; the server keeps its hash. Starting
  // again (after a crash) gives a new token, so the old one stops working.
  const start = async (request: BunRequest, clientAddress: string): Promise<Response> => {
    const found = await findNamed(request, clientAddress);
    if (found instanceof Response) return found;
    if (found.caller.machineId === undefined) return textResponse("Only a machine runs a manager: talos managers <name> start", 403);
    const sessionId = readTextField(await readJsonBody(request), "sessionId");
    if (!isRead(sessionId) || !isIdentifierName(sessionId.value)) return refusalResponse({ code: "invalid", reason: "say which talos session the manager runs as (sessionId)" });
    const token = makeToken();
    const started = await changeManager(found.record, found.manager.name, (manager, kept, atIso): KeptWork<ManagerStarted> => {
      const running: ManagerRecord = { ...manager, tokenHash: hashSecret(token), sessionId: sessionId.value, startedAtIso: atIso, stepsDone: 0 };
      return { kept: { ...kept, managers: withManager(kept.managers, running) }, answer: { ok: { settings: settingsOf(running, found.record.boardName), token } } };
    });
    if ("ok" in started) log.event(`${found.caller.by} started manager ${found.manager.name} on board ${found.record.boardName}`);
    return answerResponse(started);
  };

  // A machine telling of one session that ended names it: a newer run (another
  // session) keeps going. A person's stop stops whichever runs.
  const stop = async (request: BunRequest, clientAddress: string): Promise<Response> => {
    const found = await findNamed(request, clientAddress);
    if (found instanceof Response) return found;
    const ended = readTextField(await readJsonBody(request), "sessionId");
    const isThisRun = (sessionId: string | undefined): boolean => !isRead(ended) || ended.value === sessionId;
    const name = found.manager.name;
    if (!isThisRun(found.manager.sessionId)) return answerResponse({ ok: { name } });
    const stopped = await changeManager(found.record, name, ({ tokenHash: _tokenHash, sessionId, ...manager }, kept): KeptWork<{ name: string }> =>
      isThisRun(sessionId) ? { kept: { ...kept, managers: withManager(kept.managers, manager) }, answer: { ok: { name } } } : { answer: { ok: { name } } },
    );
    if ("ok" in stopped) log.event(`${found.caller.by} stopped manager ${name}`);
    return answerResponse(stopped);
  };

  const countRefusal = (kept: Kept, manager: ManagerRecord): Kept => ({ ...kept, managers: withManager(kept.managers, { ...manager, refusals: manager.refusals + 1 }) });

  const logRefusal = (name: string, boardName: string, doing: string, refused: { code: string; reason: string }): void =>
    log.event(`refused manager ${name} on board ${boardName}, ${doing}: ${refused.reason} (${refused.code})`);

  // The manager the token belongs to, on one of the caller's own machines.
  // The name in the address has to be that manager's: a manager that names
  // another is refused, and the refusal is counted against the one it is.
  const findManagerCall = async (request: BunRequest, clientAddress: string): Promise<Found | Response> => {
    const caller = await findCaller(request, clientAddress, true);
    if (caller instanceof Response) return caller;
    if (caller.machineId === undefined) return textResponse("A manager calls from its machine", 403);
    const token = request.headers.get(MANAGER_TOKEN_HEADER);
    if (!token) return textResponse("A manager's call needs the token talos gave it when it started", 401);
    const tokenHash = hashSecret(token);
    const found = (await findAll(caller.ownerPersonId)).find(({ manager }) => manager.tokenHash === tokenHash);
    if (!found) {
      log.event(`refused a manager call with a token no running manager has (${new URL(request.url).pathname})`);
      return textResponse("That manager token isn't a running manager's: start it with talos managers <name> start", 403);
    }
    const named = request.params.manager ?? "";
    if (named === found.manager.name) return { caller, ...found };
    const refused = { code: "not-you", reason: `this is manager ${found.manager.name}'s token, not ${named}'s` };
    logRefusal(found.manager.name, found.record.boardName, `acting as ${named}`, refused);
    await changeManager(found.record, found.manager.name, (manager, kept) => ({ kept: countRefusal(kept, manager), answer: { ok: null } }));
    return refusalResponse(refused);
  };

  const next = async (request: BunRequest, clientAddress: string): Promise<Response> => {
    const found = await findManagerCall(request, clientAddress);
    if (found instanceof Response) return found;
    const kept = readKept(found.record);
    const board = settleBoard(kept.board, new Date(nowMs()).toISOString());
    return Response.json(managerNext(board, found.manager, found.record.boardName, found.record.boardId, (taskId) => shippingHolds(board, kept.questions, taskId)), NO_STORE);
  };

  // A manager's action on a task: checked against its scope, its way of
  // working and its limits on the newest board, then done as the board's
  // own route does it, with the claim in the manager's name. Every refusal
  // is logged; those for its scope, way and limits are counted too.
  const managerAction =
    <In, Out>(action: ManagerAction, readInput: (body: unknown) => Read<In>, work: (kept: Kept, taskId: string, name: string, input: In, atIso: string, boardName: string) => KeptWork<Out>, afterSaved?: (answer: Answer<Out>, taskId: string, boardName: string) => void) =>
    async (request: BunRequest, clientAddress: string): Promise<Response> => {
      const found = await findManagerCall(request, clientAddress);
      if (found instanceof Response) return found;
      const input = readInput(await readJsonBody(request));
      if (!isRead(input)) return refusalResponse({ code: "invalid", reason: input.unreadable });
      const taskId = request.params.task ?? "";
      const { name, tokenHash } = found.manager;
      const boardName = found.record.boardName;
      const answer = await changeManager(found.record, name, (manager, kept, atIso): KeptWork<Out> => {
        if (manager.tokenHash !== tokenHash) return { answer: { refused: { code: "not-running", reason: `manager ${name} was stopped` } } };
        const refused = managerRefusal(kept.board, manager, taskId, action, Date.parse(atIso));
        if (refused !== undefined) return { kept: countRefusal(kept, manager), answer: { refused } };
        // The board's own refusals (claimed already, held) are races any
        // worker meets, not the manager stepping out of line.
        return work(kept, taskId, name, input.value, atIso, boardName);
      });
      if ("refused" in answer) logRefusal(name, boardName, `${action} ${taskId}`, answer.refused);
      afterSaved?.(answer, taskId, boardName);
      return answerResponse(answer);
    };

  // A step taken counts toward the manager's steps; a wait takes nothing.
  const countStep = (kept: Kept, name: string, given: KeptWork<StepGiven>): KeptWork<StepGiven> => {
    if (!("ok" in given.answer) || given.answer.ok.kind === "wait" || given.kept === undefined) return given;
    const managers = given.kept.managers.map((each) => (each.name === name ? { ...each, stepsDone: each.stepsDone + 1 } : each));
    return { kept: { ...given.kept, managers }, answer: given.answer };
  };

  const takeStep = (kept: Kept, taskId: string, name: string, facts: Record<string, string> | undefined, atIso: string): KeptWork<StepGiven> => {
    const untilIso = new Date(Date.parse(atIso) + CLAIM_MS).toISOString();
    return countStep(kept, name, giveUnlessHeld(kept, taskId, (board) => giveTaskStep(board, taskId, managerClaimer(name), atIso, untilIso, facts)));
  };

  const step = managerAction("step", readStepAsked, (kept, taskId, name, asked, atIso) => takeStep(kept, taskId, name, asked.facts, atIso));
  const claim = managerAction("claim", readStepAsked, (kept, taskId, name, asked, atIso) => takeStep(kept, taskId, name, asked.facts, atIso));

  const report = managerAction(
    "report",
    readStepReport,
    (kept, taskId, name, sent, atIso): KeptWork<StepReported> => reportKeepingQuestions(kept, taskId, managerClaimer(name), atIso, (board) => reportTaskStep(board, taskId, managerClaimer(name), sent, atIso)),
    (answer, taskId, boardName) => logAskedQuestions(log, answer, taskId, boardName),
  );

  const handBack = managerAction("hand-back", readHandBack, (kept, taskId, name, sent, atIso): KeptWork<{ id: string; step: string }> => {
    const worked = handBackTaskStep(kept.board, taskId, managerClaimer(name), sent, atIso);
    return { ...(worked.board !== undefined && { kept: { ...kept, board: worked.board } }), answer: worked.answer };
  });

  // The board's most corrected step, as a candidate for a suggestion
  // (docs/LOOP_PLAN.md, phase 5), and the one waiting already. shortcut: with steps in its scope, a candidate outside
  // them is no candidate, even if a step inside is corrected nearly as often;
  // count corrections by scope if managers ever share a board's steps.
  const tune = async (request: BunRequest, clientAddress: string): Promise<Response> => {
    const found = await findManagerCall(request, clientAddress);
    if (found instanceof Response) return found;
    const board = readKept(found.record).board;
    const candidate = topCandidate(board) ?? null;
    const inScope = candidate !== null && (found.manager.scope.steps?.includes(candidate.step) ?? true);
    const tuned: ManagerTune = { candidate: inScope ? candidate : null, pending: board.suggestions.pending ?? null };
    return Response.json(tuned, NO_STORE);
  };

  // One suggestion, by the manager (the board says who and when). The board
  // refuses a second while one waits, and one rejected before.
  const suggestChange = async (request: BunRequest, clientAddress: string): Promise<Response> => {
    const found = await findManagerCall(request, clientAddress);
    if (found instanceof Response) return found;
    const sent = readSuggestionSent(await readJsonBody(request));
    if (!isRead(sent)) return refusalResponse({ code: "invalid", reason: sent.unreadable });
    const { name, scope } = found.manager;
    const answer = await changeManager(found.record, name, (manager, kept, atIso): KeptWork<{ step: string }> => {
      if (!(scope.steps?.includes(sent.value.step) ?? true)) return { kept: countRefusal(kept, manager), answer: { refused: { code: "out-of-scope", reason: `${sent.value.step} is outside ${name}'s scope: suggest only for ${scope.steps?.join(", ")}` } } };
      const changed = suggest(kept.board, { ...sent.value, by: managerClaimer(name), atIso });
      return "refused" in changed ? { answer: changed } : { kept: { ...kept, board: changed.board }, answer: { ok: { step: sent.value.step } } };
    });
    if ("refused" in answer) logRefusal(name, found.record.boardName, `suggest for ${sent.value.step}`, answer.refused);
    else log.event(`manager ${name} suggested a change to ${sent.value.step} on board ${found.record.boardName}`);
    return answerResponse(answer, 201);
  };

  // The owner answered a decision in a running manager's session. When it is
  // one of its board's open questions as the manager forwarded it (see
  // forwardedQuestion), that question is answered too, by the owner: the
  // manager itself can never answer one.
  const answerForwarded = async (ownerPersonId: string, sessionId: string, decision: string, answer: string, by: string): Promise<void> => {
    const questionId = FORWARDED_QUESTION_ID.exec(decision)?.[1];
    if (questionId === undefined) return;
    const found = (await findAll(ownerPersonId)).find(({ manager }) => manager.tokenHash !== undefined && manager.sessionId === sessionId);
    if (found === undefined) return;
    const answered = await changeKept(found.record, (kept): KeptWork<null> => {
      const question = kept.questions.find((each) => each.id === questionId && each.answer === undefined);
      if (question === undefined || forwardedQuestion(question, LIMITS.maxDecisionQuestionLength) !== decision) return { answer: { ok: null } };
      const questions = answerQuestion(kept.questions, questionId, answer, by);
      return "refused" in questions ? { answer: questions } : { kept: { ...kept, questions }, answer: { ok: null } };
    });
    if ("ok" in answered) log.event(`${by} answered ${questionId} on board ${found.record.boardName} through manager ${found.manager.name}'s decision`);
  };

  return { list, add, start, stop, next, step, claim, report, handBack, tune, suggest: suggestChange, answerForwarded };
};

export type ManagerRoutes = ReturnType<typeof createManagerRoutes>;
