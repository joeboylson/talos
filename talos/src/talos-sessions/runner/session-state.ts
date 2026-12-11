// A session's state and its lane: every change to either goes through here.
import { mergeSessionEntries, type SessionEntry, type SessionState, type SessionSummary } from "../shapes";
import { steadyNow } from "../constants";
import { findKind } from "../kinds";
import { stepLane, type LaneEvent, type LaneReply, type LaneStep } from "../lanes/lane";
import { placeOutputs, stepOutputs, type CallPlace, type Outputs, type OutputsEvent, type TakenOutput } from "../lanes/outputs";
import { SESSION_LIMITS } from "../limits";
import { keptHeld, nextToSend, readAnswer, type HeldAnswer } from "../lanes/held";
import { cancelHandoff, stepHandoff, takeNote } from "./handoff";
import { catalog, handoffInput, log } from "./inputs";
import { noSuchSession, refuse } from "./refuse";
import { broadcast, broadcastSessions, heldSessions, updateHeldSession, type HeldSession, type WaitingMessage, type WaitingPermission } from "./store";
import { giveBackWaitingMessages, refuseLinkLost, setWaitingMessages } from "./messages";
import { QUESTIONS_TOOL, withAnswers } from "../questions";
import { interruptLine, permissionAnswerLine } from "../stream/stream-lines";
import { writeLine, writeMessage } from "./submit";
import { showPermissionAsks } from "./stream";
import { restartClaude } from "./lifecycle";

// The summary shows each ask's state and latest answer, and the open outputs.
// A handoff's note stays out of it: it's the session's own, and can be long.
const withAsk = (summary: SessionSummary, change: LaneStep["askChange"]): SessionSummary => {
  if (!change || change.kind === handoffInput()?.kind) return summary;
  const { kind, state, atMs, latest } = change;
  const kept = summary.asks[kind]?.latest;
  const ask = { state, atMs, ...((latest ?? kept) && { latest: latest ?? kept }) };
  return { ...summary, asks: { ...summary.asks, [kind]: ask } };
};
// The summary shows the newest open outputs that fit its budget, so a session
// can't grow the list it sends with every change.
const withOpenOutputs = (summary: SessionSummary, outputs: Outputs): SessionSummary => {
  const shown = outputs.open.map(({ id, kind, fields, atMs }) => ({ id, kind, fields, atMs }));
  const sizes = shown.map((output) => JSON.stringify(output).length);
  const firstShown = sizes.findIndex((_size, index) => sizes.slice(index).reduce((total, size) => total + size, 0) <= SESSION_LIMITS.maxSummaryOutputsBytes);
  return { ...summary, openOutputs: firstShown === -1 ? [] : shown.slice(firstShown) };
};

const withLatest = (summary: SessionSummary, { id, kind, fields }: TakenOutput): SessionSummary =>
  findKind(catalog(), kind)?.keepsLatest ? { ...summary, latestOutputs: { ...summary.latestOutputs, [kind]: { id, fields, atMs: Date.now() } } } : summary;

const toOutputEntry = ({ output: { id, kind, fields }, position }: { output: TakenOutput; position: number }): SessionEntry => ({
  kind: "output",
  entryId: id,
  outputKind: kind,
  fields,
  position,
});

// Adds outputs to the conversation once both halves are in (see placeOutputs).
export const placeOutputEntries = (sessionId: string, arrivedOutputs: TakenOutput[], arrivedPlaces: CallPlace[]): void => {
  const session = heldSessions.get(sessionId);
  if (!session || (arrivedOutputs.length === 0 && arrivedPlaces.length === 0)) return;
  const { placing, placed } = placeOutputs(session.placing, arrivedOutputs, arrivedPlaces);
  const outputEntries = placed.map(toOutputEntry);
  const entries = outputEntries.length > 0 ? mergeSessionEntries(session.entries, outputEntries, SESSION_LIMITS.maxEntriesKept) : session.entries;
  saveSession(sessionId, session, { placing, entries });
  if (outputEntries.length > 0) broadcast({ type: "session-entries", sessionId, entries: outputEntries });
};

const saveSession = (sessionId: string, session: HeldSession, changes: Partial<HeldSession>): void => {
  const next = { ...session, ...changes };
  heldSessions.set(sessionId, next);
  if (next.summary !== session.summary) broadcastSessions();
};

// A message goes in only once the turn is over, and starts a turn: nothing
// else goes in until that turn's result. isPerson: the person's own words,
// whose turn counts toward a question's one turn; talos's own (a request, an
// answer) don't. False once Claude Code has closed its input.
export const writeTurn = (sessionId: string, session: HeldSession, text: string, images: WaitingMessage["images"], isPerson: boolean): boolean => {
  const current = heldSessions.get(sessionId);
  if (current?.heldId !== session.heldId || !writeMessage(current, text, images)) return false;
  updateHeldSession(sessionId, session.heldId, { isTurnOver: false, hasConversation: true, ...(isPerson && { isAutoHandoffPaused: false }) });
  applyOutputsEvent(sessionId, { type: "turn-started", isPersonTurn: isPerson });
  setSessionState(sessionId, "working", false);
  return true;
};
const submitTalosText = (sessionId: string, session: HeldSession, text: string): boolean => writeTurn(sessionId, session, text, [], false);

const notify = (sessionId: string, dropped: readonly HeldAnswer[]): void => {
  if (dropped.length > 0) broadcast({ type: "notice", sessionId, message: "An answer was dropped: its question closed, or the session never settled" });
};

// Every lane change goes through here: step the lane, then apply what the step
// says (an output taken, an ask's change, a request to send) and return the
// mod's answer.
export const applyLaneEvent = (sessionId: string, event: LaneEvent): LaneReply => {
  // Before the session is read below, so it isn't saved over.
  if (event.type === "taken" && event.output.kind === handoffInput()?.kind) takeNote(sessionId, event.output.fields);
  const session = heldSessions.get(sessionId);
  if (!session) return null;
  const nowMs = steadyNow();
  const step = stepLane(session.lane, event, nowMs, catalog());
  const heldAnswers = event.type === "tick" ? keptHeld(session.heldAnswers, [], nowMs) : session.heldAnswers;
  saveSession(sessionId, session, { lane: step.lane, heldAnswers, summary: withAsk(session.summary, step.askChange) });
  notify(sessionId, session.heldAnswers.filter((answer) => !heldAnswers.includes(answer)));
  if (step.sent) applyOutputsEvent(sessionId, { type: "sent", output: step.sent });
  // A request that can't go in ends its ask.
  if (step.requestToSend && !submitTalosText(sessionId, session, step.requestToSend)) {
    applyLaneEvent(sessionId, { type: "person-sent" });
  }
  // A lane or answer left waiting to settle while the turn is already over gets
  // its wait now, not only when the session's state next changes.
  if (isWaitingToSettle(heldSessions.get(sessionId)) && session.isTurnOver) stepLaneWhenSettled(sessionId, session.heldId);
  return step.reply;
};

// Every change to the outputs goes through here. One just taken tells the
// lane, which counts it as an asked-for turn's answer.
export const applyOutputsEvent = (sessionId: string, event: OutputsEvent): void => {
  const session = heldSessions.get(sessionId);
  if (!session) return;
  const step = stepOutputs(session.outputs, event);
  if (step.outputs === session.outputs && !step.opened) return;
  const openSummary = step.outputs.open === session.outputs.open ? session.summary : withOpenOutputs(session.summary, step.outputs);
  const summary = step.opened ? withLatest(openSummary, step.opened) : openSummary;
  const heldAnswers = keptHeld(session.heldAnswers, step.closedIds, steadyNow());
  saveSession(sessionId, session, { outputs: step.outputs, summary, heldAnswers });
  // An output sent in a normal turn shows in the conversation too. An asked-for
  // kind's answer shows in the summary only.
  if (step.opened && !findKind(catalog(), step.opened.kind)?.requestText) placeOutputEntries(sessionId, [step.opened], []);
  notify(sessionId, session.heldAnswers.filter((answer) => !heldAnswers.includes(answer)));
  if (step.opened) applyLaneEvent(sessionId, { type: "taken", output: step.opened });
};

// isTurnOver says the turn ended (idle, or waiting on a decision's answer); a
// "needs you" for a permission prompt is mid-turn.
export const setSessionState = (sessionId: string, state: SessionState, isTurnOver = state === "idle") => {
  const session = heldSessions.get(sessionId);
  if (!session || (session.summary.state === state && session.isTurnOver === isTurnOver)) return;
  heldSessions.set(sessionId, { ...session, isTurnOver, summary: { ...session.summary, state, isTurnOver } });
  log.detail(`runner: ${sessionId} is ${state}`);
  broadcastSessions();
  if (isTurnOver) stepLaneWhenSettled(sessionId, session.heldId);
};

// Messages sent while it started wait for the start.
const hasWaitingMessages = (session: HeldSession): boolean => session.queuedMessages.length > 0 && session.summary.state !== "starting";
const isWaitingToSettle = (session: HeldSession | undefined): boolean =>
  session !== undefined && (session.restartEnv !== null || session.handoff !== null || session.lane.stage === "queued" || session.lane.stage === "answered" || session.heldAnswers.length > 0 || hasWaitingMessages(session));

// The person's oldest waiting message goes in first, in their own words: it
// ends any ask, and the session works on it.
const submitWaitingMessage = (sessionId: string, session: HeldSession): void => {
  const [next, ...rest] = session.queuedMessages;
  if (!next) return;
  setWaitingMessages(sessionId, session, rest);
  const current = heldSessions.get(sessionId);
  if (!current) return;
  // Claude Code is ending: it waits again, so the session's end gives it back.
  if (!writeTurn(sessionId, current, next.text, next.images, true)) return setWaitingMessages(sessionId, current, [next, ...current.queuedMessages]);
  applyLaneEvent(sessionId, { type: "person-sent" });
};

// Once the turn is over, a handoff under way moves on. Then an asked-for
// restart happens (what waits goes in after it). Otherwise a waiting
// message goes in. With none, a finished asked-for turn ends, then the oldest
// of a queued ask and the held answers goes in. One per turn: what goes in
// starts a turn, and the next goes in once that one is over.
const sendNextWhenSettled = (sessionId: string): void => {
  const session = heldSessions.get(sessionId);
  if (!session || session.isStopping || stepHandoff(sessionId, session)) return;
  if (session.restartEnv) return restartClaude(sessionId, session, session.restartEnv);
  if (hasWaitingMessages(session)) return submitWaitingMessage(sessionId, session);
  if (session.lane.stage === "answered") applyLaneEvent(sessionId, { type: "settled" });
  const current = heldSessions.get(sessionId);
  if (!current) return;
  const next = nextToSend(current.lane, current.heldAnswers);
  if (next === "ask") return void applyLaneEvent(sessionId, { type: "settled" });
  if (!next) return;
  // Held until it goes in, so a second click is refused meanwhile; then it
  // closes its question.
  if (!submitTalosText(sessionId, current, next.text)) return;
  const sent = heldSessions.get(sessionId);
  if (!sent) return;
  saveSession(sessionId, sent, { heldAnswers: sent.heldAnswers.filter((answer) => answer !== next) });
  applyOutputsEvent(sessionId, { type: "answered", id: next.outputId });
};

// A queued request goes in, and a finished asked-for turn ends, only once the
// session's turn is over: its result comes once, at the real end, even when a
// person's own Stop hook keeps the turn going.
const stepLaneWhenSettled = (sessionId: string, token: string): void => {
  const session = heldSessions.get(sessionId);
  const isReady = session?.heldId === token && session.isTurnOver;
  if (!isReady || !isWaitingToSettle(session)) return;
  sendNextWhenSettled(sessionId);
};

export const sendWhenSettled = (sessionId: string): void => {
  const session = heldSessions.get(sessionId);
  if (session) stepLaneWhenSettled(sessionId, session.heldId);
};

export const askForOutput = (sessionId: string, kind: unknown): Response => {
  // A malformed request is turned down before anything is looked up, so it
  // always throws for the caller, whatever session it names.
  if (typeof kind !== "string" || !findKind(catalog(), kind)?.requestText || kind === handoffInput()?.kind) return new Response("expected a kind that can be asked for", { status: 400 });
  const session = heldSessions.get(sessionId);
  if (!session) return noSuchSession(sessionId);
  if (session.lane.stage !== "none") return refuse("already-asking", "It's already being asked for something");
  if (session.summary.link === "lost") return refuseLinkLost();
  applyLaneEvent(sessionId, { type: "ask", kind });
  return new Response(null, { status: 204 });
};

export const answerOutput = (sessionId: string, outputId: unknown, choice: unknown): Response => {
  if (typeof outputId !== "string" || !Number.isInteger(choice)) return new Response("expected an output id and a choice", { status: 400 });
  const session = heldSessions.get(sessionId);
  if (!session) return noSuchSession(sessionId);
  const answer = readAnswer(session.outputs, session.heldAnswers, catalog(), outputId, Number(choice), steadyNow());
  if ("code" in answer) return refuse(answer.code, answer.reason);
  saveSession(sessionId, session, { heldAnswers: [...session.heldAnswers, answer] });
  if (session.isTurnOver) stepLaneWhenSettled(sessionId, session.heldId);
  return new Response(null, { status: 204 });
};

// Until Claude Code answers its start (still starting, shown as stuck, or a
// failed start) no turn runs, unless one it began on its own waits on a
// permission. An interrupt then would only mark its first real turn as stopped.
const hasNoTurnYet = (session: HeldSession): boolean =>
  session.summary.state === "starting" || (session.summary.state === "needs-you" && !session.isTurnOver && session.waitingPermissions.length === 0);

// Stops the running turn; the session takes messages after. What waited goes
// back to the page: the person stopping the turn may want to say something else.
export const interruptSession = (sessionId: string): Response => {
  const session = heldSessions.get(sessionId);
  if (!session) return noSuchSession(sessionId);
  if (session.isTurnOver || hasNoTurnYet(session)) return refuse("not-running", "It isn't working on anything");
  if (!writeLine(session, interruptLine(crypto.randomUUID()))) return noSuchSession(sessionId);
  updateHeldSession(sessionId, session.heldId, { isInterrupting: true });
  cancelHandoff(sessionId);
  giveBackWaitingMessages(sessionId);
  return new Response(null, { status: 204 });
};

// Stops the running turn so this waiting message goes in next. The others
// still wait, after it. Checked by its id first: if it already went in, the
// turn running now may be its own, so nothing is stopped.
export const sendWaitingNow = (sessionId: string, messageId: unknown): Response => {
  if (typeof messageId !== "string") return new Response("expected a messageId", { status: 400 });
  const session = heldSessions.get(sessionId);
  if (!session) return noSuchSession(sessionId);
  const chosen = session.queuedMessages.find(({ id }) => id === messageId);
  if (!chosen) return refuse("closed", "That message isn't waiting any more");
  // One starting has no turn to stop, one interrupt is enough for a turn, and a
  // handoff's own turns have to finish: the message goes in after.
  const isHandingOff = session.handoff !== null;
  const shouldInterrupt = !isHandingOff && !session.isTurnOver && !session.isInterrupting && !hasNoTurnYet(session);
  if (shouldInterrupt && !writeLine(session, interruptLine(crypto.randomUUID()))) return noSuchSession(sessionId);
  setWaitingMessages(sessionId, session, [chosen, ...session.queuedMessages.filter((message) => message !== chosen)]);
  if (shouldInterrupt) updateHeldSession(sessionId, session.heldId, { isInterrupting: true });
  sendWhenSettled(sessionId);
  return new Response(null, { status: 204 });
};

const DENIED_FROM_PAGE = "The person said no from the talos page";

const settlePermission = (sessionId: string, session: HeldSession, waiting: WaitingPermission, answer: Parameters<typeof permissionAnswerLine>[2]): Response => {
  if (!writeLine(session, permissionAnswerLine(waiting.requestId, waiting.toolUseId, answer))) return noSuchSession(sessionId);
  const rest = session.waitingPermissions.filter((ask) => ask !== waiting);
  showPermissionAsks(sessionId, session, rest);
  if (rest.length === 0) setSessionState(sessionId, "working", false);
  return new Response(null, { status: 204 });
};

// Answers a permission question Claude Code is waiting on. One already
// answered (or ended with its turn) is closed.
export const answerPermission = (sessionId: string, toolUseId: unknown, isAllowed: unknown): Response => {
  if (typeof toolUseId !== "string" || typeof isAllowed !== "boolean") return new Response("expected a toolUseId and isAllowed", { status: 400 });
  const session = heldSessions.get(sessionId);
  if (!session) return noSuchSession(sessionId);
  const waiting = session.waitingPermissions.find((ask) => ask.toolUseId === toolUseId);
  if (!waiting) return refuse("closed", "That prompt was already answered");
  // Allowed as it is, Claude would be told the person didn't answer.
  if (isAllowed && waiting.tool === QUESTIONS_TOOL) return refuse("not-a-choice", "Claude's questions need answers");
  // Allow runs the whole call, so whoever allows it has to have been able to
  // see all of it. Checked here, whatever sent the answer.
  // (The asks shown are in the same order as the calls waiting.)
  const shown = session.summary.permissionAsks?.[session.waitingPermissions.indexOf(waiting)];
  if (isAllowed && !shown?.details) return refuse("not-shown", "Talos can't show all of this, so it can't be allowed");
  return settlePermission(sessionId, session, waiting, isAllowed ? { allow: true, input: waiting.input } : { allow: false, message: DENIED_FROM_PAGE });
};

// Answers Claude Code's own questions, one answer for each, in order.
export const answerQuestions = (sessionId: string, toolUseId: unknown, answers: unknown): Response => {
  if (typeof toolUseId !== "string" || !Array.isArray(answers)) return new Response("expected a toolUseId and answers", { status: 400 });
  const session = heldSessions.get(sessionId);
  if (!session) return noSuchSession(sessionId);
  const waiting = session.waitingPermissions.find((ask) => ask.toolUseId === toolUseId && ask.tool === QUESTIONS_TOOL);
  if (!waiting) return refuse("closed", "Those questions were already answered");
  const input = withAnswers(waiting.input, answers);
  if (!input) return refuse("not-a-choice", "Those answers don't fit the questions");
  return settlePermission(sessionId, session, waiting, { allow: true, input });
};
