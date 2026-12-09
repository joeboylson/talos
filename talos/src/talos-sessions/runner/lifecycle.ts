// Starting a session, holding it, and ending it.
import { LINK_ENV_KEYS } from "../link/link-protocol";
import type { StartSessionRequest } from "../client/runner-protocol";
import { buildSessionEnv, withOpenFileLimit } from "../claude/session-env";
import { buildSessionSettings } from "../claude/session-settings";
import { NO_LANE } from "../lanes/lane";
import { NO_OUTPUTS, NO_PLACING } from "../lanes/outputs";
import { checkFolder, claudeCommand, handoffInput, log, onSessionEnd, paths, replyLengthInput, startLongestWaitMs } from "./inputs";
import { maxRewrites } from "../reply-length";
import { NO_REPLY } from "./reply";
import { refuse } from "./refuse";

const SESSION_EXIT_WAIT_MS = 5000;
const SPARE_STOP_BLOCKS = 3;
import { giveBackWaitingMessages } from "./messages";
import { removeNotes } from "./handoff";
import { setSessionState } from "./session-state";
import { START_REQUEST_ID, followErrors, followStream } from "./stream";
import { writeLine } from "./submit";
import { writeWhole } from "./write-whole";
import { broadcastSessions, heldSessions, runnerState, startingSessions, type HeldSession } from "./store";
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

const startHeldSession = async ({ sessionId, name, folderName, path, env = {} }: StartSessionRequest): Promise<Response> => {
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
    "--session-id",
    crypto.randomUUID(),
    "--settings",
    buildSessionSettings(sessionEnv, handoffInput() !== undefined),
    "--plugin-dir",
    runnerState.modSnapshotFolder,
    "--permission-mode",
    "auto",
  ];
  const child = Bun.spawn(
    [...withOpenFileLimit(SESSION_LIMITS.maxSessionOpenFiles), ...claudeArgs],
    {
      cwd: path,
      // The caller's env goes in the spawn env only, never --settings, which
      // anything on the machine can read in the process list. Talos's own
      // variables still win, and Claude Code's session marks are still dropped.
      env: buildSessionEnv({ ...process.env, ...env }, { ...sessionEnv, [LINK_ENV_KEYS.token]: linkToken }),
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      // Its own process group, as a terminal gave it, so ending the session
      // reaches what it started too.
      detached: true,
    },
  );

  heldSessions.set(sessionId, {
    summary: { sessionId, name, folderName, path, state: "starting", asks: {}, openOutputs: [], ...(replyLength && { replyLevel: replyLength.defaultLevel }) },
    child,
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
    link: { token: linkToken, isCheckedIn: false, secret: null, lastHeardAtMs: 0 },
    startedAtMs: Date.now(),
    isTurnOver: false,
    isInterrupting: false,
    reply: NO_REPLY,
    handoff: null,
    isAutoHandoffPaused: false,
    hasConversation: false,
    freshTokens: null,
    contextAskedAtMs: 0,
  });
  saveSessionGroups();
  void followStream(sessionId, heldId, child.stdout).catch((error: unknown) => log.warn(`runner: couldn't read ${sessionId}'s stream: ${error}`));
  void followErrors(sessionId, child.stderr).catch(() => {});
  // The Agent SDK's first line too: Claude Code answers it once it's ready.
  writeLine(heldSessions.get(sessionId)!, `${JSON.stringify({ type: "control_request", request_id: START_REQUEST_ID, request: { subtype: "initialize" } })}\n`);
  setTimeout(() => showStuckStart(sessionId, heldId), startLongestWaitMs()).unref();
  void child.exited.then(() => forgetSession(sessionId, heldId)).catch((error: unknown) => log.warn(`runner: couldn't clean up ${sessionId}: ${error}`));
  log.event(`runner: started session ${sessionId} in ${path}`);
  broadcastSessions();
  return new Response(null, { status: 201 });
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
// after (like putting trust back) can't be undone by a session still closing.
// One that won't go within the wait is killed outright.
export const endSession = async (session: HeldSession): Promise<void> => {
  signalSession(session, "SIGTERM");
  const hasExited = await Promise.race([session.child.exited.then(() => true), Bun.sleep(SESSION_EXIT_WAIT_MS).then(() => false)]);
  if (!hasExited) signalSession(session, "SIGKILL");
  await session.child.exited;
  // What it started may outlive Claude by a moment, or ignore SIGTERM.
  signalSession(session, "SIGKILL");
};
