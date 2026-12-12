// Following a session's stream: each line Claude Code writes changes the
// session (see stream/stream-lines.ts for what a line can be).
import { describeCalls } from "../call-details";
import { showHidden } from "../clean";
import { COPIED_LIMITS, SESSION_LIMITS } from "../limits";
import { QUESTIONS_TOOL, readAskedQuestions } from "../questions";
import { readStreamLine, type StreamEvent } from "../stream/stream-lines";
import { addConversation } from "./conversation";
import { askContextUse, noteReset, noteTurnFailed, takeContextUse } from "./handoff";
import { log } from "./inputs";
import { hideReply, settleReply } from "./reply";
import { applyOutputsEvent, setSessionState } from "./session-state";
import { broadcast, broadcastSessions, heldSessions, updateHeldSession, type HeldSession, type WaitingPermission } from "./store";

// The control request a session's start is, answered once Claude Code is ready.
export const START_REQUEST_ID = "talos-start";

export const showPermissionAsks = (sessionId: string, session: HeldSession, waitingPermissions: WaitingPermission[]): void => {
  const { permissionAsks: _shown, ...summary } = session.summary;
  // Claude's own questions are shown as questions.
  const calls = waitingPermissions.filter(({ tool }) => tool !== QUESTIONS_TOOL);
  const details = describeCalls(calls);
  const permissionAsks = waitingPermissions.map((waiting) => {
    const { toolUseId, tool, input } = waiting;
    const questions = tool === QUESTIONS_TOOL && typeof input === "object" && input !== null ? readAskedQuestions(Reflect.get(input, "questions")) : null;
    return { id: toolUseId, tool: showHidden(tool).slice(0, COPIED_LIMITS.maxNameTextLength), details: details[calls.indexOf(waiting)] ?? null, ...(questions && { questions }) };
  });
  heldSessions.set(sessionId, { ...session, waitingPermissions, summary: permissionAsks.length > 0 ? { ...summary, permissionAsks } : summary });
  broadcastSessions();
};

// A turn that ended on an open question waits for the person. One talos
// interrupted doesn't close a question: it's still worth answering.
const endTurn = (sessionId: string, session: HeldSession, isError: boolean): void => {
  settleReply(sessionId);
  if (isError && !session.isInterrupting) noteTurnFailed(sessionId);
  if (!(isError && session.isInterrupting)) applyOutputsEvent(sessionId, { type: "turn-ended" });
  const current = heldSessions.get(sessionId);
  if (!current) return;
  const { isSelfStarted: _ended, ...summary } = current.summary;
  heldSessions.set(sessionId, { ...current, isInterrupting: false, summary });
  showPermissionAsks(sessionId, heldSessions.get(sessionId)!, []);
  askContextUse(sessionId);
  setSessionState(sessionId, current.summary.openOutputs.length > 0 ? "needs-you" : "idle", true);
};

// Conversation while no turn of talos's runs is one Claude Code started on its
// own (a background task's notice): it's working until that turn's result.
const startSelfTurn = (sessionId: string, session: HeldSession): void => {
  updateHeldSession(sessionId, session.heldId, { summary: { ...session.summary, isSelfStarted: true } });
  setSessionState(sessionId, "working", false);
};

const applyStreamEvent = (sessionId: string, session: HeldSession, event: StreamEvent): void => {
  // Also after a slow start was shown as stuck (the answer comes once), but
  // not over a turn Claude Code began on its own as it started.
  const isTurnUnderWay = session.waitingPermissions.length > 0 || session.summary.isSelfStarted === true;
  if (event.type === "control-answer" && event.requestId === START_REQUEST_ID && !isTurnUnderWay) {
    // No turn has run yet, so none is being stopped.
    updateHeldSession(sessionId, session.heldId, { isInterrupting: false, ...(event.isOk && { restartFallbackEnv: null }) });
    setSessionState(sessionId, event.isOk ? "idle" : "needs-you", event.isOk);
    if (event.isOk) askContextUse(sessionId);
  }
  if (event.type === "conversation") {
    if (session.isTurnOver && session.summary.state !== "starting") startSelfTurn(sessionId, session);
    addConversation(sessionId, event.items);
    askContextUse(sessionId, true);
  }
  if (event.type === "context-use") takeContextUse(sessionId, { usedTokens: event.usedTokens, maxTokens: event.maxTokens });
  if (event.type === "reply-sent-back") hideReply(sessionId);
  if (event.type === "usage-limits") broadcast({ type: "usage-limits", sessionId, limits: event.limits });
  if (event.type === "reset") noteReset(sessionId, event.conversationId);
  if (event.type === "turn-over") endTurn(sessionId, session, event.isError);
  if (event.type === "permission-ask") {
    const { requestId, toolUseId, tool, input } = event;
    showPermissionAsks(sessionId, session, [...session.waitingPermissions, { requestId, toolUseId, tool, input }]);
    setSessionState(sessionId, "needs-you", false);
  }
  if (event.type === "permission-cancel") {
    const waiting = session.waitingPermissions.filter(({ requestId }) => requestId !== event.requestId);
    showPermissionAsks(sessionId, session, waiting);
    if (waiting.length === 0 && !session.isTurnOver) setSessionState(sessionId, "working", false);
  }
};

// Reads the stream a line at a time. A line too long to be one Claude Code
// writes is dropped whole, so one can't make the runner hold an endless line.
// shortcut: the limit counts characters, not bytes, so a line of non-ASCII text
// may hold up to 3 times the bytes; count bytes if that memory ever matters.
export const followStream = async (sessionId: string, heldId: string, stdout: ReadableStream<Uint8Array>): Promise<void> => {
  const decoder = new TextDecoder();
  const isTooLong = (length: number) => length > SESSION_LIMITS.maxStreamLineBytes;
  const warnDropped = () => log.warn(`runner: dropped a line from ${sessionId}'s stream past ${SESSION_LIMITS.maxStreamLineBytes} bytes`);
  // The unfinished line is kept in pieces and joined once its newline comes:
  // joining on every chunk copies a long line (an image) over and over.
  let unfinished: string[] = [];
  let unfinishedLength = 0;
  // Set once the unfinished line is dropped for its length: the rest of it,
  // up to its newline, is dropped too, not read as a line of its own.
  let isSkippingLine = false;
  for await (const chunk of stdout) {
    const parts = decoder.decode(chunk, { stream: true }).split("\n");
    const tail = parts.pop() ?? "";
    const finishedLength = unfinishedLength + (parts[0]?.length ?? 0);
    const finishedLine = parts.length > 0 && !isSkippingLine && !isTooLong(finishedLength) ? [[...unfinished, parts[0]].join("")] : [];
    const lines = [...finishedLine, ...parts.slice(1).filter((line) => !isTooLong(line.length))];
    if (parts.length > 0) {
      if (lines.length < parts.length - (isSkippingLine ? 1 : 0)) warnDropped();
      unfinished = [];
      unfinishedLength = 0;
      isSkippingLine = false;
    }
    if (!isSkippingLine) {
      unfinished.push(tail);
      unfinishedLength += tail.length;
    }
    if (isTooLong(unfinishedLength)) {
      warnDropped();
      unfinished = [];
      unfinishedLength = 0;
      isSkippingLine = true;
    }
    for (const line of lines.filter((text) => text.trim())) {
      const session = heldSessions.get(sessionId);
      if (session?.heldId !== heldId) return;
      const event = readStreamLine(line);
      // One line that can't be applied mustn't stop the rest being read.
      try {
        if (event) applyStreamEvent(sessionId, session, event);
      } catch (error) {
        log.warn(`runner: couldn't apply a line from ${sessionId}'s stream: ${error}`);
      }
    }
  }
};

// What Claude Code says outside its stream goes to the runner's log, a line at a time.
export const followErrors = async (sessionId: string, stderr: ReadableStream<Uint8Array>): Promise<void> => {
  for await (const chunk of stderr) log.detail(`runner: ${sessionId} says: ${new TextDecoder().decode(chunk).trim().slice(0, 500)}`);
};
