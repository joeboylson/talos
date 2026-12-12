// Starting a session, holding it, and ending it.
import { LINK_ENV_KEYS } from "../link/link-protocol";
import type { LockedSession, StartSessionRequest } from "../client/runner-protocol";
import { withOpenFileLimit } from "../../talos-utils";
import { buildSessionEnv } from "../claude/session-env";
import { buildSessionSettings } from "../claude/session-settings";
import { NO_LANE } from "../lanes/lane";
import { NO_OUTPUTS, NO_PLACING } from "../lanes/outputs";
import { catalog, checkFolder, claudeCommand, handoffInput, log, onSessionEnd, paths, replyLengthInput, startLongestWaitMs } from "./inputs";
import { mcpToolName } from "../kinds";
import { maxRewrites } from "../reply-length";
import { NO_REPLY } from "./reply";
import { noSuchSession, refuse } from "./refuse";

const SESSION_EXIT_WAIT_MS = 5000;
const SPARE_STOP_BLOCKS = 3;
import { giveBackWaitingMessages } from "./messages";
import { removeNotes } from "./handoff";
import { sendWhenSettled, setSessionState } from "./session-state";
import { START_REQUEST_ID, followErrors, followStream } from "./stream";
import { writeLine } from "./submit";
import { writeWhole } from "./write-whole";
import { broadcast, broadcastSessions, heldSessions, runnerState, startingSessions, updateHeldSession, type HeldSession } from "./store";
import { SESSION_LIMITS } from "../limits";

// Written on every start and end, so it lists the groups of the sessions held now.
// A failed write (a full disk) is only logged: thrown mid-start or mid-end, it
// would leave a session listed forever.
const saveSessionGroups = (): void => {
  const groups = [...heldSessions.values()].map(({ child, startedAtMs }) => ({ groupId: child.pid, atMs: startedAtMs }));
  try {
    writeWhole(paths().sessionGroups, JSON.stringify(groups));
  } catch (error) {
    log.warn(`runner: couldn't save the session groups: ${error}`);
  }
};

const forgetSession = (sessionId: string, token: string) => {
  const session = heldSessions.get(sessionId);
  if (session?.heldId !== token) return;
  giveBackWaitingMessages(sessionId);
  heldSessions.delete(sessionId);
  saveSessionGroups();
  removeNotes(sessionId);
  log.event(`runner: session ${sessionId} ended`);
  broadcastSessions();
  onSessionEnd(sessionId);
};

// Not a refusal: a runner that's going away is like one that isn't there.
const STOPPING = () => new Response("the session runner is stopping", { status: 503 });

const refuseNewSession = (sessionId: string): Response | null => {
  if (runnerState.isStopping) return STOPPING();
  if (runnerState.cannotStartWhy) return refuse("no-claude-code", runnerState.cannotStartWhy, 503);
  if (heldSessions.has(sessionId) || startingSessions.has(sessionId)) return refuse("already-running", `${sessionId} is already running`);
  if (heldSessions.size + startingSessions.size >= SESSION_LIMITS.maxSessions) return refuse("too-many-sessions", "too many sessions", 429);
  return null;
};

// The name is held from the first check until the session is recorded, so a
// second start can't take it and a stop can wait for it (see waitForStart).
export const startSession = (request: StartSessionRequest): Promise<Response> => {
  const refusal = refuseNewSession(request.sessionId);
  if (refusal) return Promise.resolve(refusal);
  const starting = startHeldSession(request).finally(() => startingSessions.delete(request.sessionId));
  startingSessions.set(request.sessionId, starting);
  return starting;
};

export const waitForStart = async (sessionId: string): Promise<void> => {
  await startingSessions.get(sessionId)?.catch(() => {});
};

// A locked session's Claude Code: none of the machine's settings or MCP
// servers, its file tools kept in its folder (--restricted), only its tools,
// and nothing asked: what isn't allowed is turned down (dontAsk). talos-sessions'
// own tools stay allowed, so it can still answer what it's asked for.
const lockedArgs = (locked: LockedSession): string[] => {
  const allowed = [...locked.allowedTools, ...catalog().kinds.map((kind) => mcpToolName(kind.toolName))];
  return ["--setting-sources", "", "--strict-mcp-config", "--restricted", "--tools", locked.tools.join(","), "--allowedTools", allowed.join(","), ...(locked.model ? ["--model", locked.model] : [])];
};

// Spawns Claude Code in the session's folder. conversationArgs: a new
// conversation (--session-id) or the one a restart carries on (--resume).
const spawnClaude = (path: string, env: Record<string, string>, conversationArgs: string[], locked: LockedSession | null) => {
  const replyLength = replyLengthInput();
  // The mod reads these from its env to reach the session runner; pinned in
  // --settings (below) as well as the spawn env so a project's own settings
  // can't change them.
  const sessionEnv = {
    [LINK_ENV_KEYS.socket]: paths().linkSocket,
    // An edit to the mod never reloads it mid-session (the snapshot can't
    // change anyway), and the pinned Claude Code never updates itself.
    CLAUDE_CODE_PLUGIN_DIR_WATCH: "0",
    DISABLE_AUTOUPDATER: "1",
    // Claude Code ends a turn sent back more than 8 times in a row, which is
    // fewer than a reply can be. The extra ones are for other hooks.
    ...(replyLength && { CLAUDE_CODE_STOP_HOOK_BLOCK_CAP: String(maxRewrites(replyLength) + SPARE_STOP_BLOCKS) }),
  };
  // In the spawn env only: the mod unsets it once it has checked in.
  const linkToken = crypto.randomUUID();
  // Headless: no terminal, JSON lines both ways (see stream/stream-lines.ts).
  // Its own messages come back too, so the conversation has them in order;
  // permission questions come on the stream. Auto mode: Claude Code approves
  // what it judges safe itself, and asks the person on the page about the rest.
  const claudeArgs = [
    ...claudeCommand(),
    "-p",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--verbose",
    "--replay-user-messages",
    "--permission-prompt-tool",
    "stdio",
    ...conversationArgs,
    "--settings",
    buildSessionSettings(sessionEnv, handoffInput() !== undefined, locked?.settings),
    "--plugin-dir",
    runnerState.modSnapshotFolder,
    ...(locked ? lockedArgs(locked) : []),
    "--permission-mode",
    locked ? "dontAsk" : "auto",
  ];
  const child = Bun.spawn(
    [...withOpenFileLimit(SESSION_LIMITS.maxSessionOpenFiles, "talos-session"), ...claudeArgs],
    {
      cwd: path,
      // The caller's env goes in the spawn env only, never --settings, which
      // anything on the machine can read in the process list. Talos's own
      // variables still win, and Claude Code's session marks are still dropped.
      env: buildSessionEnv({ ...process.env, ...env, ...locked?.env }, { ...sessionEnv, [LINK_ENV_KEYS.token]: linkToken }),
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      // Its own process group, as a terminal gave it, so ending the session
      // reaches what it started too.
      detached: true,
    },
  );
  return { child, link: { token: linkToken, isCheckedIn: false, secret: null, lastHeardAtMs: 0 }, startedAtMs: Date.now() };
};

// Reads the held session's new Claude Code and asks it to start.
const followClaude = (sessionId: string, heldId: string): void => {
  const { child } = heldSessions.get(sessionId)!;
  saveSessionGroups();
  void followStream(sessionId, heldId, child.stdout).catch((error: unknown) => log.warn(`runner: couldn't read ${sessionId}'s stream: ${error}`));
  void followErrors(sessionId, child.stderr).catch(() => {});
  // The Agent SDK's first line too: Claude Code answers it once it's ready.
  writeLine(heldSessions.get(sessionId)!, `${JSON.stringify({ type: "control_request", request_id: START_REQUEST_ID, request: { subtype: "initialize" } })}\n`);
  setTimeout(() => showStuckStart(sessionId, heldId), startLongestWaitMs()).unref();
  void child.exited.then(() => endOrFallBack(sessionId, heldId)).catch((error: unknown) => log.warn(`runner: couldn't clean up ${sessionId}: ${error}`));
  broadcastSessions();
};

// A restart's new Claude Code that exits before it's ready doesn't end the
// session: it starts again on its old env. Any other exit ends it.
const endOrFallBack = (sessionId: string, heldId: string): void => {
  const session = heldSessions.get(sessionId);
  const fallbackEnv = session?.heldId === heldId ? session.restartFallbackEnv : null;
  if (!session || !fallbackEnv || runnerState.isStopping || session.isStopping) return forgetSession(sessionId, heldId);
  fallBack(sessionId, session, fallbackEnv, "its new Claude Code exited as it started");
};

// Resumes only a conversation Claude Code has saved: a resume of one it
// hasn't (nothing sent yet, or just cleared) makes it exit at once.
const startClaudeAgain = (sessionId: string, session: HeldSession, heldId: string, env: Record<string, string>, restartFallbackEnv: Record<string, string> | null): void => {
  const conversationArgs = [session.hasConversation ? "--resume" : "--session-id", session.conversationId];
  const spawned = spawnClaude(session.summary.path, env, conversationArgs, session.locked);
  // The old Claude Code had no tool or permission question left: its turn was over.
  heldSessions.set(sessionId, { ...session, ...spawned, heldId, env, restartFallbackEnv, runningTools: new Map(), waitingPermissions: [], isInterrupting: false });
  followClaude(sessionId, heldId);
};

// Only when even the old env can't start it again does the session end, as
// nothing is left running it.
const fallBack = (sessionId: string, session: HeldSession, env: Record<string, string>, why: string): void => {
  log.warn(`runner: couldn't restart ${sessionId} (${why}); starting it again as it was`);
  broadcast({ type: "restart-failed", sessionId, reason: why });
  const heldId = crypto.randomUUID();
  const { link: _linkShown, ...summary } = session.summary;
  heldSessions.set(sessionId, { ...session, heldId, summary: { ...summary, state: "starting", isTurnOver: false } });
  try {
    startClaudeAgain(sessionId, heldSessions.get(sessionId)!, heldId, env, null);
  } catch (error) {
    log.warn(`runner: couldn't start ${sessionId} again: ${error}`);
    forgetSession(sessionId, heldId);
  }
};

// A locked session past its time is ended, unless it's gone (or another
// started under its name) by then.
const stopWhenDue = (sessionId: string, stopAtMs: number): void => {
  const session = heldSessions.get(sessionId);
  if (session?.locked?.stopAtMs !== stopAtMs || session.isStopping) return;
  log.event(`runner: ${sessionId} reached its time; stopping it`);
  updateHeldSession(sessionId, session.heldId, { isStopping: true });
  void endSession(session).catch((error: unknown) => log.warn(`runner: couldn't stop ${sessionId}: ${error}`));
};

const startHeldSession = async ({ sessionId, name, folderName, path, env = {}, locked }: StartSessionRequest): Promise<Response> => {
  // The session runner checks the folder itself, so nothing that reaches its
  // socket can start Claude anywhere else.
  const folder = await checkFolder(folderName, path);
  if (!folder.isAllowed) return refuse(folder.code, folder.reason, 403);
  // Nothing from here until the session is held waits for anything, so a stop
  // either finds it held or is seen here. It never has to wait for the check.
  // Known gap: if the disk goes bad right now, the spawn below can hang, and
  // every session with it.
  if (runnerState.isStopping) return STOPPING();

  const heldId = crypto.randomUUID();
  const conversationId = crypto.randomUUID();
  const replyLength = replyLengthInput();
  const spawned = spawnClaude(path, env, ["--session-id", conversationId], locked ?? null);
  const stopAtMs = locked?.stopAfterMs === undefined ? undefined : Date.now() + locked.stopAfterMs;
  heldSessions.set(sessionId, {
    ...spawned,
    summary: { sessionId, name, folderName, path, state: "starting", asks: {}, openOutputs: [], ...(replyLength && { replyLevel: replyLength.defaultLevel }) },
    queuedMessages: [],
    entries: [],
    runningTools: new Map(),
    waitingPermissions: [],
    lane: NO_LANE,
    outputs: NO_OUTPUTS,
    nextPosition: 0,
    placing: NO_PLACING,
    heldAnswers: [],
    heldId,
    isTurnOver: false,
    isInterrupting: false,
    reply: NO_REPLY,
    handoff: null,
    isAutoHandoffPaused: false,
    hasConversation: false,
    freshTokens: null,
    contextAskedAtMs: 0,
    conversationId,
    restartEnv: null,
    env,
    restartFallbackEnv: null,
    isStopping: false,
    locked: locked ? { ...locked, ...(stopAtMs !== undefined && { stopAtMs }) } : null,
  });
  followClaude(sessionId, heldId);
  if (stopAtMs !== undefined) setTimeout(() => stopWhenDue(sessionId, stopAtMs), stopAtMs - Date.now()).unref();
  log.event(`runner: started session ${sessionId} in ${path}`);
  return new Response(null, { status: 201 });
};

// Asks for a new Claude Code with this extra env, on the same conversation.
// Answers at once: the restart waits until the turn (and any handoff) is over.
export const restartSession = async (sessionId: string, env: Record<string, string>): Promise<Response> => {
  await waitForStart(sessionId);
  const session = heldSessions.get(sessionId);
  if (!session) return noSuchSession(sessionId);
  updateHeldSession(sessionId, session.heldId, { restartEnv: env });
  sendWhenSettled(sessionId);
  return new Response(null, { status: 204 });
};

// Swaps the session's Claude Code for a new one on the same conversation. It
// sets a new heldId first, so the old one's stream, link and exit are ignored
// and its exit doesn't end the session. It counts as a start, so a stop waits for it.
export const restartClaude = (sessionId: string, session: HeldSession, env: Record<string, string>): void => {
  const heldId = crypto.randomUUID();
  const { link: _linkShown, ...summary } = session.summary;
  heldSessions.set(sessionId, { ...session, heldId, restartEnv: null, isTurnOver: false, summary: { ...summary, state: "starting", isTurnOver: false } });
  broadcastSessions();
  log.event(`runner: restarting ${sessionId}`);
  const restarting = (async () => {
    await endSession(session);
    const current = heldSessions.get(sessionId);
    // A stop that came in while the old one was closing (like a locked
    // session's time running out) wins over the restart.
    if (runnerState.isStopping || current?.heldId !== heldId || current.isStopping) return forgetSession(sessionId, heldId);
    startClaudeAgain(sessionId, current, heldId, env, session.env);
  })()
    .catch((error: unknown) => {
      const current = heldSessions.get(sessionId);
      if (runnerState.isStopping || current?.heldId !== heldId || current.isStopping) return forgetSession(sessionId, heldId);
      fallBack(sessionId, current, session.env, String(error));
    })
    .then(() => new Response(null, { status: 204 }))
    .finally(() => startingSessions.delete(sessionId));
  startingSessions.set(sessionId, restarting);
};

// A session whose Claude Code never said it's ready is stuck: it needs the
// person, mid-turn, so nothing goes into it (what was sent waits, and goes in
// once it starts).
const showStuckStart = (sessionId: string, token: string): void => {
  const session = heldSessions.get(sessionId);
  if (session?.heldId !== token || session.summary.state !== "starting") return;
  log.warn(`runner: ${sessionId} hasn't started`);
  setSessionState(sessionId, "needs-you", false);
};

// Claude leads its own process group (spawned detached), so signalling the group
// reaches what it started too, like a `nohup cmd &` from a Bash call. One that
// left the group (setsid) is out of reach.
const signalSession = (session: HeldSession, signal: NodeJS.Signals): void => {
  try {
    process.kill(-session.child.pid, signal);
  } catch {
    session.child.kill(signal);
  }
};

// Ends a session and waits until its Claude process is gone, so whatever comes
// after (like a new Claude Code on the same conversation) can't be undone by a
// session still closing.
// One that won't go within the wait is killed outright.
export const endSession = async (session: HeldSession): Promise<void> => {
  signalSession(session, "SIGTERM");
  const hasExited = await Promise.race([session.child.exited.then(() => true), Bun.sleep(SESSION_EXIT_WAIT_MS).then(() => false)]);
  if (!hasExited) signalSession(session, "SIGKILL");
  await session.child.exited;
  // What it started may outlive Claude by a moment, or ignore SIGTERM.
  signalSession(session, "SIGKILL");
};
