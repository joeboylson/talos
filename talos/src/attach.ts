// Attach itself (see attach-view.ts): follows the runner's events for one
// session, shows them on the screen (attach-screen.ts), and acts on each
// message typed. Ctrl+P opens the command list (attach-palette.ts).
import { createCliRenderer, type CliRenderer } from "@opentui/core";
import type { Drafts } from "./app/drafts";
import { openPalette } from "./attach-palette";
import { createAttachScreen, type AttachPlace } from "./attach-screen";
import { callBlock, entryBlock, isTurnRunning, noteBlock, pendingMessages, permissionParts, questionParts, readTyped, reportedStatus, statusParts, withoutSaved, type AttachAction, type Block, type PendingMessage, type SentMessage } from "./attach-view";
import { cliError } from "./cli";
import { loopNoteAfter, readHistory, readLoop } from "./loops";
import { LOADING_STEP_MS } from "./marks";
import type { LoopRun } from "./talos-loops";
import type { PermissionAskShown, QuestionAnswer, RunnerEvent, SessionEntry, SessionSummary, SessionsConnection } from "./talos-sessions";

type AttachedSessions = Pick<SessionsConnection, "follow" | "send" | "sendNow" | "answer" | "answerPermission" | "answerQuestions" | "interrupt">;

export const leftRunning = (name: string): string => `left ${name} running`;

// The app keeps these between visits to a session: what's typed but not sent,
// and the ids of messages sent, so one given back later isn't lost. signal
// leaves the session, as going to another page does.
export type AppPlace = AttachPlace & { signal: AbortSignal; drafts: Drafts; sentIds: Set<string> };
type AttachOptions = { isColored: boolean; openMenu: (sessionId: string) => Promise<string | null>; place?: AppPlace };

// Runs until the person leaves or the session ends, and says which. Passed
// its renderer, so a test can read the screen and press keys.
export const runAttach = async (
  renderer: CliRenderer,
  sessions: AttachedSessions,
  sessionId: string,
  { isColored, openMenu, place }: AttachOptions,
): Promise<string> => {
  let session: SessionSummary | null = null;
  let sent: readonly SentMessage[] = [];
  let shownPending: readonly PendingMessage[] = [];
  let shownStatus: string | null = null;
  // The answers so far to the questions with this id, sent once there's one for each.
  let answering: { id: string; answers: readonly QuestionAnswer[] } = { id: "", answers: [] };
  let isMenuOpen = false;
  let hasEnded = false;
  let loadingStep = 0;
  // The loop's history as last read: null before the first read, which only sets it.
  let loopHistory: readonly LoopRun[] | null = null;
  let isReadingLoop = false;
  let shownLoopProblem = "";
  // A tool shows once it has finished; until then it's the running one.
  const shownEntries = new Set<string>();
  const runningTools = new Map<string, string>();

  let leave = (_why: string): void => {};
  const ended = new Promise<string>((resolve) => {
    leave = resolve;
  });
  const leaveRunning = () => leave(leftRunning(session?.name ?? sessionId));
  // A signal, like the SSH connection closing, ends the screen by itself.
  renderer.once("destroy", leaveRunning);
  place?.signal.addEventListener("abort", leaveRunning, { once: true });

  // Drawn again only when they change: the session reports far more often.
  const showPending = () => {
    if (hasEnded) return;
    const next = pendingMessages(session, sent);
    if (!Bun.deepEquals(next, shownPending)) screen.showPending((shownPending = next));
  };
  const setSent = (next: readonly SentMessage[]) => {
    sent = next;
    showPending();
  };
  const note = (text: string) => void (!hasEnded && screen.addBlocks([noteBlock(text)]));
  const problem = (text: string) => void (!hasEnded && screen.addBlocks([noteBlock(text, "red")]));

  const sendMessage = async (text: string) => {
    const requestId = crypto.randomUUID();
    setSent([...sent, { requestId, text }]);
    place?.sentIds.add(requestId);
    screen.scrollToEnd();
    const result = await sessions.send(sessionId, text, [], requestId).catch((error: unknown) => ({ ok: false as const, reason: String(error) }));
    // Left before it failed, so there's no bubble to show it in.
    if (!result.ok && hasEnded) place?.drafts.giveBack(sessionId, text);
    if (!result.ok) setSent(sent.map((message) => (message.requestId === requestId ? { ...message, problem: result.reason } : message)));
  };
  const sendNow = async (id: string) => {
    const result = await sessions.sendNow(sessionId, id);
    if (!result.ok) problem(result.reason);
  };
  const answeredOf = (id: string | undefined) => (id === answering.id ? answering.answers : []);
  const answerQuestion = async (id: string, answer: QuestionAnswer) => {
    const answers = [...answeredOf(id), answer];
    answering = { id, answers };
    showState();
    const questions = session?.permissionAsks?.find((ask) => ask.id === id)?.questions ?? [];
    if (answers.length < questions.length) return;
    const result = await sessions.answerQuestions(sessionId, id, answers).catch((error: unknown) => ({ ok: false as const, reason: String(error) }));
    if (result.ok) return;
    problem(result.reason);
    // Asked again from the first, since none of them got there.
    if (answering.id === id) answering = { id: "", answers: [] };
    showState();
  };
  const act = async (action: AttachAction) => {
    if (action.do === "nothing") return;
    if (action.do === "send") return sendMessage(action.text);
    if (action.do === "answer-question") return answerQuestion(action.id, action.answer);
    const result =
      action.do === "answer"
        ? await sessions.answer(sessionId, action.outputId, action.choice)
        : await sessions.answerPermission(sessionId, action.id, action.isAllowed);
    if (!result.ok) problem(result.reason);
  };

  // On its own, the command list asks its questions with Clack, which needs the
  // terminal to itself. The app asks them in itself. What happens meanwhile shows once it closes.
  const showMenu = async () => {
    if (isMenuOpen) return;
    isMenuOpen = true;
    if (!place) await renderer.suspend();
    const said = await openMenu(sessionId).catch((error: unknown) => String(error));
    isMenuOpen = false;
    if (renderer.isDestroyed || hasEnded) return;
    if (!place) await renderer.resume();
    screen.input.focus();
    if (said) note(said);
  };

  // Stops the running turn; false if none is running.
  const halt = () => {
    if (!session || !isTurnRunning(session)) return false;
    void sessions.interrupt(sessionId).catch((error: unknown) => problem(String(error)));
    return true;
  };

  const screen = createAttachScreen(
    renderer,
    {
      onSubmit: (text) => {
        // Nothing can be sent until the session is known, so it goes back in the box.
        if (!session) return screen.giveBack(text);
        void act(readTyped(text, session, answeredOf(session.permissionAsks?.[0]?.id).length)).catch((error: unknown) => problem(String(error)));
      },
      // Ctrl-C stops the running turn; with none running, it leaves, as Ctrl-D does.
      onInterrupt: () => void (halt() || leaveRunning()),
      onHalt: halt,
      onLeave: leaveRunning,
      onSendNow: (id) => void sendNow(id).catch((error: unknown) => problem(String(error))),
      onMenu: () => void showMenu().catch((error: unknown) => leave(String(error))),
    },
    isColored,
    place,
  );
  place?.drafts.open(sessionId, screen.giveBack);

  // Drawn again only for another call, so it stays put while it's read.
  let shownCall: Pick<PermissionAskShown, "id" | "details"> | null = null;
  const showCall = (ask: PermissionAskShown | undefined) => {
    const next = ask?.details && !ask.questions ? { id: ask.id, details: ask.details } : null;
    if (Bun.deepEquals(next, shownCall)) return;
    shownCall = next;
    screen.showCall(ask && next ? callBlock(ask.tool, next.details) : null);
  };

  const showState = () => {
    if (!session) return;
    const [ask] = session.permissionAsks ?? [];
    screen.showAsking(ask?.questions ? questionParts(ask.questions, answeredOf(ask.id).length) : ask ? permissionParts(ask.tool, ask.details) : []);
    showCall(ask);
    showPending();
    const canSendNow = shownPending.some(({ id }) => id !== undefined);
    screen.showStatus(statusParts(session, [...runningTools.values()].at(-1) ?? null, canSendNow, loadingStep));
  };
  const showEntries = (entries: readonly SessionEntry[]) => {
    // Takes away a reply that a shorter one is replacing. It's forgotten too,
    // so it's drawn again if the shorter one never comes.
    entries.forEach((entry) => {
      if (entry.kind !== "text" || !entry.isReplaced) return;
      screen.removeBlock(entry.entryId);
      shownEntries.delete(entry.entryId);
    });
    const fresh = [...entries].sort((a, b) => a.position - b.position).filter(({ entryId }) => !shownEntries.has(entryId));
    fresh.forEach((entry) => {
      const isRunning = entry.kind === "tool" && entry.outcome === "running";
      if (isRunning) runningTools.set(entry.entryId, `${entry.toolName}${entry.summary ? ` ${entry.summary}` : ""}`);
      else runningTools.delete(entry.entryId);
      if (!isRunning && !(entry.kind === "text" && entry.isReplaced)) shownEntries.add(entry.entryId);
    });
    setSent(withoutSaved(sent, fresh));
    const drawn = fresh.flatMap((entry) => {
      const block = entryBlock(entry);
      return block ? [{ id: entry.entryId, block }] : [];
    });
    screen.addBlocks(drawn.map(({ block }) => block), drawn.map(({ id }) => id));
    showState();
  };
  // The runner tells the session nothing about a loop's runs, so its history
  // is read again on each report, and a new run gets a line with the next time.
  const noteLoopRun = async () => {
    if (isReadingLoop) return;
    isReadingLoop = true;
    const [loop, history] = await Promise.all([readLoop(sessionId), readHistory(sessionId)]).finally(() => (isReadingLoop = false));
    const said = loop && loopHistory && loopNoteAfter(loop, session?.name ?? sessionId, loopHistory, history, Date.now());
    loopHistory = history;
    if (said) note(said);
  };
  const takeBack = (text: string, requestId: string | undefined) => {
    const isOurs = sent.some((message) => message.requestId === requestId);
    // Sent from here before this chat was closed and opened again.
    const isFromBefore = requestId !== undefined && place?.sentIds.has(requestId) === true;
    if (!isOurs && !isFromBefore) return note(`not sent: ${text}`);
    setSent(sent.filter((message) => message.requestId !== requestId));
    screen.giveBack(text);
  };
  const onEvent = (event: RunnerEvent) => {
    if (renderer.isDestroyed || hasEnded) return;
    if (event.type === "session-entries" && event.sessionId === sessionId) showEntries(event.entries);
    if (event.type === "notice" && event.sessionId === sessionId) note(event.message);
    if (event.type === "restart-failed" && event.sessionId === sessionId) note(`couldn't switch accounts (${event.reason}); kept the old one`);
    if (event.type === "message-returned" && event.sessionId === sessionId) takeBack(event.text, event.requestId);
    if (event.type !== "sessions") return;
    const shownName = session?.name ?? sessionId;
    session = event.sessions.find((one) => one.sessionId === sessionId) ?? null;
    if (!session) return leave(`${shownName} ended`);
    const status = reportedStatus(session);
    if (status && status !== shownStatus) note((shownStatus = status));
    showState();
    // Shown once, not on every report, while a loop file stays broken.
    void noteLoopRun().catch((error: unknown) => String(error) !== shownLoopProblem && problem((shownLoopProblem = String(error))));
  };
  const following = sessions.follow(onEvent);
  void following.ended.then(
    () => leave("the session runner stopped"),
    (error: unknown) => leave(String(error)),
  );

  const loading = setInterval(() => {
    if (session?.state !== "working" && session?.state !== "starting") return;
    loadingStep += 1;
    showState();
  }, LOADING_STEP_MS);

  const why = await ended;
  hasEnded = true;
  clearInterval(loading);
  following.stop();
  renderer.off("destroy", leaveRunning);
  if (place && !renderer.isDestroyed) {
    place.drafts.close(sessionId, screen.input.plainText);
    screen.close();
  }
  return why;
};

export const attachToSession = async (sessions: SessionsConnection, sessionId: string): Promise<void> => {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw cliError("attach needs a terminal", `talos sessions ${sessionId} send "<text>"`, 2);
  const renderer = await createCliRenderer({ exitOnCtrlC: false, openConsoleOnError: false });
  const why = await runAttach(renderer, sessions, sessionId, { isColored: !process.env.NO_COLOR, openMenu: (name) => openPalette(sessions, name) }).finally(async () => {
    renderer.destroy();
    await renderer.closed;
  });
  // The session can end while the command list is open, with Clack's key mode
  // on and its cursor hidden, so both are put back.
  process.stdin.setRawMode(false);
  process.stdout.write(`\r\x1b[2K\x1b[?25h[talos] ${why}\n`);
  process.exit(0);
};
