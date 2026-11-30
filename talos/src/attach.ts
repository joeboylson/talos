// Attach itself (see attach-view.ts): follows the runner's events for one
// session, shows them on the screen (attach-screen.ts), and acts on each
// message typed. Ctrl+P opens the command list (attach-palette.ts).
import { createCliRenderer, type CliRenderer } from "@opentui/core";
import { openPalette } from "./attach-palette";
import { createAttachScreen } from "./attach-screen";
import { entryBlock, isTurnRunning, noteBlock, permissionParts, readTyped, reportedStatus, statusParts, withoutSaved, type AttachAction, type Block, type SentMessage } from "./attach-view";
import { cliError } from "./cli";
import type { RunnerEvent, SessionEntry, SessionSummary, SessionsConnection } from "./talos-sessions";

type AttachedSessions = Pick<SessionsConnection, "follow" | "send" | "answer" | "answerPermission" | "interrupt">;

// Runs until the person leaves or the session ends, and says which. Passed
// its renderer, so a test can read the screen and press keys.
export const runAttach = async (
  renderer: CliRenderer,
  sessions: AttachedSessions,
  sessionName: string,
  { isColored, openMenu }: { isColored: boolean; openMenu: (sessionName: string) => Promise<string | null> },
): Promise<string> => {
  let session: SessionSummary | null = null;
  let sent: readonly SentMessage[] = [];
  let shownStatus: string | null = null;
  let isMenuOpen = false;
  // A tool shows once it has finished; until then it's the running one.
  const shownEntries = new Set<string>();
  const runningTools = new Map<string, string>();

  let leave = (_why: string): void => {};
  const ended = new Promise<string>((resolve) => {
    leave = resolve;
  });
  const leaveRunning = () => leave(`left ${sessionName} running`);
  // A signal, like the SSH connection closing, ends the screen by itself.
  renderer.once("destroy", leaveRunning);

  const setSent = (next: readonly SentMessage[]) => {
    if (next !== sent) screen.showSent((sent = next));
  };
  const note = (text: string) => screen.addBlocks([noteBlock(text)]);
  const problem = (text: string) => screen.addBlocks([noteBlock(text, "red")]);

  const sendMessage = async (text: string) => {
    const requestId = crypto.randomUUID();
    setSent([...sent, { requestId, text }]);
    screen.scrollToEnd();
    const result = await sessions.send(sessionName, text, [], requestId).catch((error: unknown) => ({ ok: false as const, reason: String(error) }));
    if (!result.ok) setSent(sent.map((message) => (message.requestId === requestId ? { ...message, problem: result.reason } : message)));
  };
  const act = async (action: AttachAction) => {
    if (action.do === "nothing") return;
    if (action.do === "send") return sendMessage(action.text);
    const result =
      action.do === "answer"
        ? await sessions.answer(sessionName, action.outputId, action.choice)
        : await sessions.answerPermission(sessionName, action.id, action.isAllowed);
    if (!result.ok) problem(result.reason);
  };

  // The command list asks its questions with Clack, which needs the terminal
  // to itself. What happens meanwhile shows once it closes.
  const showMenu = async () => {
    if (isMenuOpen) return;
    isMenuOpen = true;
    await renderer.suspend();
    const said = await openMenu(sessionName).catch((error: unknown) => String(error));
    isMenuOpen = false;
    if (renderer.isDestroyed) return;
    await renderer.resume();
    screen.input.focus();
    if (said) note(said);
  };

  const screen = createAttachScreen(
    renderer,
    {
      onSubmit: (text) => {
        // Nothing can be sent until the session is known, so it goes back in the box.
        if (!session) return screen.giveBack(text);
        void act(readTyped(text, session)).catch((error: unknown) => problem(String(error)));
      },
      // Ctrl-C stops the running turn; with none running, it leaves, as Ctrl-D does.
      onInterrupt: () => {
        if (!session || !isTurnRunning(session)) return leaveRunning();
        void sessions.interrupt(sessionName).catch((error: unknown) => problem(String(error)));
      },
      onLeave: leaveRunning,
      onMenu: () => void showMenu().catch((error: unknown) => leave(String(error))),
    },
    isColored,
  );

  const showState = () => {
    if (!session) return;
    const [ask] = session.permissionAsks ?? [];
    screen.showAsking(ask ? permissionParts(ask.tool, ask.summary) : []);
    screen.showStatus(statusParts(session, [...runningTools.values()].at(-1) ?? null));
  };
  const showEntries = (entries: readonly SessionEntry[]) => {
    const fresh = [...entries].sort((a, b) => a.position - b.position).filter(({ entryId }) => !shownEntries.has(entryId));
    fresh.forEach((entry) => {
      const isRunning = entry.kind === "tool" && entry.outcome === "running";
      if (isRunning) runningTools.set(entry.entryId, `${entry.toolName}${entry.summary ? ` ${entry.summary}` : ""}`);
      else runningTools.delete(entry.entryId);
      if (!isRunning) shownEntries.add(entry.entryId);
    });
    setSent(withoutSaved(sent, fresh));
    screen.addBlocks(fresh.map(entryBlock).filter((block): block is Block => block !== null));
    showState();
  };
  const takeBack = (text: string, requestId: string | undefined) => {
    if (!sent.some((message) => message.requestId === requestId)) return note(`not sent: ${text}`);
    setSent(sent.filter((message) => message.requestId !== requestId));
    screen.giveBack(text);
  };
  const onEvent = (event: RunnerEvent) => {
    if (renderer.isDestroyed) return;
    if (event.type === "session-entries" && event.sessionName === sessionName) showEntries(event.entries);
    if (event.type === "notice" && event.sessionName === sessionName) note(event.message);
    if (event.type === "message-returned" && event.sessionName === sessionName) takeBack(event.text, event.requestId);
    if (event.type !== "sessions") return;
    session = event.sessions.find((one) => one.sessionName === sessionName) ?? null;
    if (!session) return leave(`${sessionName} ended`);
    const status = reportedStatus(session);
    if (status && status !== shownStatus) note((shownStatus = status));
    showState();
  };
  const following = sessions.follow(onEvent);
  void following.ended.then(
    () => leave("the session runner stopped"),
    (error: unknown) => leave(String(error)),
  );

  const why = await ended;
  following.stop();
  return why;
};

export const attachToSession = async (sessions: SessionsConnection, sessionName: string): Promise<void> => {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw cliError("attach needs a terminal", `talos sessions ${sessionName} send "<text>"`, 2);
  const renderer = await createCliRenderer({ exitOnCtrlC: false, openConsoleOnError: false });
  const why = await runAttach(renderer, sessions, sessionName, { isColored: !process.env.NO_COLOR, openMenu: openPalette }).finally(async () => {
    renderer.destroy();
    await renderer.closed;
  });
  // The session can end while the command list is open, with Clack's key mode
  // on and its cursor hidden, so both are put back.
  process.stdin.setRawMode(false);
  process.stdout.write(`\r\x1b[2K\x1b[?25h[talos] ${why}\n`);
  process.exit(0);
};
