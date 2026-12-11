import { watchFile } from "node:fs";
import { mkdir } from "node:fs/promises";
import { hostname } from "node:os";
import {
  BEARER_PREFIX,
  ENV_KEYS,
  KEEP_ALIVE_GONE_MS,
  LIMITS,
  RECONNECT_DELAY_MS,
  SERVER_ROUTES,
  createLogger,
  httpOriginFromServerUrl,
  isSafeServerUrl,
  mergeSessionEntries,
  readLogsMode,
  readServerToMachine,
  requireEnv,
  toIdentifierName,
  WS_CLOSE_CODES,
  type AccountsShown,
  type LoopShown,
  type MachineToServer,
  type ServerToMachine,
  type SessionEntry,
  type SessionSummary,
} from "talos-shared";
import {
  CREDENTIALS_FOLDER_MODE,
  FOLDERS_CHECK_MS,
  FOLDERS_FILE,
  PAIRING_BUSY_WAIT_MS,
  RECENT_FOLDERS_FILE,
  RETRY_LONGEST_WAIT_MS,
  RUNNER_SCRIPT,
  TALOS_FOLDER,
} from "./constants";
import { accountToStartOn, recordSessionAccount, watchAccounts } from "./accounts";
import { SWEEP_EVERY_MS, sweepWorkers } from "./workers";
import { LOOPS_REPORT_MS, changeLoopFromPage, readShownLoops, removeLoop } from "./loops";
import { endManagerSession, managerSessions } from "./managers";
import { createStatusLine } from "./status-line";
import { readCredentials, saveCredentials } from "./credentials";
import { changeFolders, readFolders, renameFolder } from "./folders";
import { allowedRecentFolders, readRecentFolders, saveRecentFolder } from "./recent-folders";
import { readShownImage } from "./shown-images";
import { checkPlace, listSubfolders, startProblemOf } from "./subfolders";
import { connectToSessions, type Result } from "./talos-sessions";
import { connectToHub, retryWaitFor, type LinkChange } from "./talos-machine-link";
import { toSharedEvent, type SharedRunnerEvent } from "./session-bridge";
import { startLocalStatusServer } from "./local-status-server";
import { acceptMachine } from "./pairing";
import { TALOS_LIMITS } from "./limits";

// The server turned away a pairing: too many from this address.
const isPairingBusy = (error: unknown): boolean => error instanceof Error && error.message.includes("/api/pair/start failed: 429");

// Waits double from the first to the longest; a minute when the server says
// too many pairing requests came from here, since each try counts as one more.
export const retryWaitMs = (failedAttempts: number, error: unknown): number =>
  isPairingBusy(error) ? PAIRING_BUSY_WAIT_MS : retryWaitFor(failedAttempts, RECONNECT_DELAY_MS, RETRY_LONGEST_WAIT_MS);

// Short, so the retry line stays one line: a network failure's code (like
// ECONNREFUSED) says it all.
const describeFailure = (error: unknown): string => {
  if (isPairingBusy(error)) return "too many pairing requests from here";
  const code = error instanceof Error ? Reflect.get(error, "code") : undefined;
  if (typeof code === "string") return code;
  return error instanceof Error ? error.message : String(error);
};

// True when a call to the session runner failed: the runner said so, or its
// socket failed (a failed fetch has a code but no syscall; a file error has
// both). talos shows any other error as it is, like a folder list it can't
// read, since retrying won't help.
const isRunnerProblem = (error: unknown): boolean =>
  error instanceof Error &&
  (error.message.includes("session runner") || (typeof (error as NodeJS.ErrnoException).code === "string" && !("syscall" in error)));

const SESSIONS_LATEST = "sessions";
const FOLDERS_LATEST = "folders";
const ACCOUNTS_LATEST = "accounts";

// `talos connect`: pair this machine if it isn't yet, connect to the server
// through talos-machine-link, and stay connected. This is the wiring: the link
// keeps the connection and sends what's kept again after each reconnect; talos
// decides what's sent and what the server's commands mean.
export const runConnect = async (): Promise<void> => {
  const serverUrl = requireEnv(ENV_KEYS.serverUrl);
  if (!isSafeServerUrl(serverUrl)) {
    throw new Error(`${ENV_KEYS.serverUrl} must start with wss:// (ws:// only works for a server on this computer)`);
  }
  const serverOrigin = httpOriginFromServerUrl(serverUrl);
  const wantedMachineName = toIdentifierName(process.env[ENV_KEYS.machineName] || hostname());
  // Everything talos connect says is a log line, so all of it goes to stderr.
  const statusLine = createStatusLine((text) => process.stderr.write(text), process.stderr.isTTY === true);
  const log = createLogger(
    readLogsMode(process.env[ENV_KEYS.logsMode]),
    (line) => {
      statusLine.end();
      console.error(line);
    },
    (line) => {
      statusLine.end();
      console.warn(line);
    },
  );
  const sessions = connectToSessions({ home: TALOS_FOLDER, runnerScript: RUNNER_SCRIPT });

  // What talos changes as it runs: the name the server gave it, and the latest
  // sessions and entries (merged here; the link sends them again whenever it
  // reconnects).
  let machineName = wantedMachineName;
  let latestSessions: SessionSummary[] = [];
  let shownLoops: Record<string, LoopShown> = {};
  let sessionAccounts: Record<string, string> = {};
  let sessionManagers: Record<string, string> = {};
  // Null until accounts are first saved: with none, nothing is sent, as before accounts.
  let shownAccounts: AccountsShown | null = null;
  let entriesBySession: Record<string, SessionEntry[]> = {};

  // The server's name for the machine is kept too, for folder identifiers.
  const getAcceptedMachineKey = async (): Promise<string> => {
    const accepted = await acceptMachine(serverUrl, serverOrigin, wantedMachineName, log);
    machineName = accepted.machineName;
    return accepted.machineKey;
  };

  const reportChange = (change: LinkChange) => {
    if (change.isConnected) {
      statusLine.end();
      return log.event(`talos: connected to ${serverUrl}`);
    }
    // While the server can't be reached, keep trying on one line.
    if ("error" in change) {
      const seconds = Math.round(change.retryInMs / 1000);
      const failure = `talos: can't reach ${serverOrigin}: ${describeFailure(change.error)}`;
      return statusLine.show(`${failure}; trying again in ${seconds}s (${change.failedAttempts} tries)`, `${failure}; trying again`);
    }
    if (change.closeCode === null) return log.event("talos: heard nothing from the server for too long; reconnecting");
    log.event(`talos: disconnected (${change.closeCode}${change.reason ? `: ${change.reason}` : ""})`);
    // Another talos on this machine connected with its key: reconnecting
    // would replace it, and it would replace this one, back and forth.
    if (change.closeCode === WS_CLOSE_CODES.machineReplaced) {
      log.warn("talos: another talos on this machine took over; this one stops");
      process.exit(0);
    }
  };

  const link = connectToHub({
    hubUrl: new URL(SERVER_ROUTES.machineSocket, serverUrl),
    getKey: getAcceptedMachineKey,
    headersFor: (machineKey) => ({ Authorization: `${BEARER_PREFIX}${machineKey}` }),
    // The session runner can be down (restarting, or `talos runner stop`), or
    // answer in a way this talos doesn't know, so a page command can fail; the
    // page is told, and it's logged rather than let Bun quit on the rejection.
    onMessage: (value) => {
      const message = readServerToMachine(value);
      if (!message) return log.warn("talos: the server sent a message talos can't read; ignoring it");
      if (message.type === "ping") return;
      void handleServerMessage(message).catch((error: unknown) => {
        log.warn(`talos: couldn't handle ${message.type} from the server (${error})`);
        const problem = isRunnerProblem(error) ? "That didn't reach the session runner; try again" : `That couldn't be done: ${error instanceof Error ? error.message : error}`;
        tellPage(problem, "requestId" in message ? message.requestId : undefined);
      });
    },
    onChange: reportChange,
    retryWaitMs,
    limits: {
      silentAfterMs: KEEP_ALIVE_GONE_MS,
      maxBatchBytes: LIMITS.maxEntriesBatchBytes,
      maxBatchItems: LIMITS.maxEntriesKept,
      resendBytesPerMs: TALOS_LIMITS.resendBytesPerMs,
    },
  });
  const sendToServer = (message: MachineToServer): boolean => link.send(message);

  const entriesMessage = (sessionId: string) => (entries: SessionEntry[]) => ({ type: "session-entries" as const, sessionId, entries });

  const keepSessions = () => {
    const withLoops = latestSessions.map((session) => {
      const loop = shownLoops[session.sessionId];
      const account = sessionAccounts[session.sessionId];
      const manager = sessionManagers[session.sessionId];
      return { ...session, ...(loop && { loop }), ...(account && { account }), ...(manager && { manager }) };
    });
    link.keepLatest(SESSIONS_LATEST, { type: "sessions", sessions: withLoops });
  };
  // The talos command and the session runner change loops too, each from its
  // own process, so their files are read again, and sent only once they differ.
  // Managers' files too, which mark their sessions.
  const reportLoops = async () => {
    const next = await readShownLoops(Date.now());
    const managers = await managerSessions();
    if (Bun.deepEquals(next, shownLoops) && Bun.deepEquals(managers, sessionManagers)) return;
    shownLoops = next;
    sessionManagers = managers;
    keepSessions();
  };
  const reportLoopsThenWait = (): void => {
    void reportLoops()
      .catch((error: unknown) => log.warn(`talos: couldn't read the loops (${error})`))
      .finally(() => setTimeout(reportLoopsThenWait, LOOPS_REPORT_MS));
  };

  const keepLatest = (runnerEvent: Exclude<SharedRunnerEvent, { type: "notice" | "message-returned" | "usage-limits" | "restart-failed" }>) => {
    if (runnerEvent.type === "sessions") {
      latestSessions = runnerEvent.sessions;
      const liveSessionIds = new Set(latestSessions.map(({ sessionId }) => sessionId));
      Object.keys(entriesBySession).filter((sessionId) => !liveSessionIds.has(sessionId)).forEach((sessionId) => link.dropFeed(sessionId));
      entriesBySession = Object.fromEntries(Object.entries(entriesBySession).filter(([sessionId]) => liveSessionIds.has(sessionId)));
      // The server drops entries for a session it hasn't heard of, so the
      // session list is kept as a latest message: sent before any feed.
      return keepSessions();
    }
    const { sessionId } = runnerEvent;
    const mergedEntries = mergeSessionEntries(entriesBySession[sessionId] ?? [], runnerEvent.entries, LIMITS.maxEntriesKept);
    entriesBySession = { ...entriesBySession, [sessionId]: mergedEntries };
    link.keepFeed(sessionId, mergedEntries, entriesMessage(sessionId));
    link.sendLive(sessionId, runnerEvent.entries);
  };

  const sendFolders = async () => {
    const folders = await readFolders();
    const recentFolders = allowedRecentFolders(await readRecentFolders(), folders);
    link.keepLatest(FOLDERS_LATEST, { type: "folders", folders, recentFolders });
    log.detail(`talos: told the server about ${folders.length} folder(s)`);
  };

  // A failed folder read is logged, not thrown: Bun quits on an unhandled
  // rejection, which would take this machine offline.
  const sendFoldersOrWarn = () => void sendFolders().catch((error: unknown) => log.warn(`talos: couldn't send the folders (${error})`));

  const sessionNameOf = (id: string): string => latestSessions.find(({ sessionId }) => sessionId === id)?.name ?? id;
  const forwardRunnerEvent = (runnerEvent: SharedRunnerEvent) => {
    if (runnerEvent.type === "message-returned") {
      const { sessionId, text, requestId } = runnerEvent;
      return sendToServer({ type: "message-returned", sessionId, text, ...(requestId && { requestId }) });
    }
    if (runnerEvent.type === "usage-limits") return accounts.noteUsageLimits(runnerEvent.sessionId, runnerEvent.limits);
    if (runnerEvent.type === "restart-failed") return void accounts.noteRestartFailed(runnerEvent.sessionId, sessionNameOf(runnerEvent.sessionId), runnerEvent.reason);
    if (runnerEvent.type === "notice") {
      return sendToServer({ type: "error", message: `${sessionNameOf(runnerEvent.sessionId)}: ${runnerEvent.message}`.slice(0, LIMITS.maxMachineErrorLength) });
    }
    keepLatest(runnerEvent);
  };

  // Sessions run in the session runner, which outlives talos. If the runner
  // goes away (`talos runner stop`), talos starts a fresh one. It tells the page
  // which sessions ended with the runner; otherwise they, and anything waiting
  // in them, vanish without a word. It asks first, because the runner also cuts
  // off a reader that fell behind while its sessions keep running.
  // A manager whose session went with the runner is stopped on the server too
  // (the runner can't tell it, as it does when a session ends), but only
  // when the runner said what still runs.
  const forgetRunnerSessions = async () => {
    const answered = await sessions.sessions().catch(() => null);
    const stillRunning = answered ?? [];
    const stillIds = new Set(stillRunning.map(({ sessionId }) => sessionId));
    const endedManagers = answered === null ? [] : Object.keys(await managerSessions()).filter((sessionId) => !stillIds.has(sessionId));
    endedManagers.forEach((sessionId) => void endManagerSession(sessionId).catch((error: unknown) => log.warn(`managers: couldn't tell the server ${sessionId}'s manager stopped (${error})`)));
    const ended = latestSessions.filter(({ sessionId }) => !stillIds.has(sessionId)).map(({ name }) => name);
    if (ended.length > 0) tellPage(`The session runner stopped; ended ${ended.join(", ")}`);
    forwardRunnerEvent(toSharedEvent({ type: "sessions", sessions: stillRunning }));
  };
  const followRunner = async (): Promise<void> => {
    await sessions.ensureRunning();
    await sessions.follow((runnerEvent) => forwardRunnerEvent(toSharedEvent(runnerEvent))).ended;
  };
  const followRunnerWithRetry = (): void => {
    followRunner()
      .catch((error: unknown) => log.warn(`talos: lost the session runner (${error})`))
      .finally(async () => {
        await forgetRunnerSessions().catch((error: unknown) => log.warn(`talos: couldn't tell which sessions ended (${error})`));
        setTimeout(followRunnerWithRetry, RECONNECT_DELAY_MS);
      });
  };

  // What the owner tried and couldn't do is shown on their page, so a click
  // never fails silently.
  // With the request's id, it's shown on the page that asked.
  const tellPage = (problem: string, requestId?: string) =>
    sendToServer({ type: "error", message: problem.slice(0, LIMITS.maxMachineErrorLength), ...(requestId && { requestId }) });
  const reportRefusal = (result: Result, requestId?: string) => {
    if (!result.ok) tellPage(result.reason, requestId);
  };

  // A session starts only in a folder this machine allows, or inside one,
  // found by name in its own folder list. The folder path the page sends is
  // only compared with the saved one, never used. Once the session runner has
  // been asked, a call that fails may still have started it, so the page
  // hears "unknown", never to try again.
  const startSession = async ({ place, sessionId, name, requestId }: Extract<ServerToMachine, { type: "start-session" }>) => {
    const checked = await checkPlace(place);
    if ("problem" in checked) return sendToServer({ type: "start-failed", requestId, problem: checked.problem });
    // Recorded first, so switching never takes it for one on no account.
    const account = await accountToStartOn();
    await recordSessionAccount(sessionId, account);
    const result = await sessions.start(sessionId, place.folderName, checked.path, { name, ...(account && { env: account.env }) }).catch((error: unknown) => {
      log.warn(`talos: couldn't tell whether ${sessionId} started (${error})`);
      return null;
    });
    if (!result) return sendToServer({ type: "start-failed", requestId, problem: "unknown" });
    if (!result.ok) return sendToServer({ type: "start-failed", requestId, problem: startProblemOf(result.code) });
    sendToServer({ type: "session-started", requestId, sessionId });
    return saveRecentFolder(checked.path, log.warn);
  };

  // Sent once and never kept, so an old list is never sent again.
  const sendSubfolders = async ({ place, search, after, isAhead, requestId }: Extract<ServerToMachine, { type: "list-subfolders" }>) =>
    sendToServer({ type: "subfolders", requestId, ...(await listSubfolders(place, { search, after }, isAhead)) });

  // Only for a session that's running now: a loop left for one that has ended
  // would never be removed.
  const changeLoop = async (message: Extract<ServerToMachine, { type: "save-loop" | "stop-loop" }>) => {
    const { sessionId, requestId } = message;
    const isRunning = (await sessions.sessions()).some((session) => session.sessionId === sessionId);
    if (!isRunning) return tellPage("That session isn't running", requestId);
    const problem = message.type === "save-loop" ? await changeLoopFromPage(sessionId, message.change) : await removeLoop(sessionId);
    if (problem) return tellPage(problem, requestId);
    await reportLoops();
  };

  // The owner, on the page: renamed this machine or a folder, or started,
  // messaged or stopped a session.
  const handleServerMessage = async (message: Exclude<ServerToMachine, { type: "ping" }>): Promise<unknown> => {
    if (message.type === "list-subfolders") return sendSubfolders(message);
    if (message.type === "start-session") return startSession(message);
    if (message.type === "read-image") return sendToServer({ type: "image", requestId: message.requestId, ...(await readShownImage(message.sessionId, message.imageId)) });
    if (message.type === "interrupt-session") return reportRefusal(await sessions.interrupt(message.sessionId), message.requestId);
    if (message.type === "hand-off-session") return reportRefusal(await sessions.handOff(message.sessionId), message.requestId);
    if (message.type === "set-handoff-settings") return reportRefusal(await sessions.setHandoffSettings(message.settings), message.requestId);
    if (message.type === "send-waiting-now") return reportRefusal(await sessions.sendNow(message.sessionId, message.messageId), message.requestId);
    if (message.type === "save-loop" || message.type === "stop-loop") return changeLoop(message);
    if (message.type === "answer-permission") {
      const { sessionId, toolUseId, isAllowed, requestId } = message;
      return reportRefusal(await sessions.answerPermission(sessionId, toolUseId, isAllowed), requestId);
    }
    if (message.type === "answer-questions") return reportRefusal(await sessions.answerQuestions(message.sessionId, message.toolUseId, message.answers), message.requestId);
    if (message.type === "set-reply-level") return reportRefusal(await sessions.setReplyLevel(message.sessionId, message.level), message.requestId);
    if (message.type === "send-to-session") return reportRefusal(await sessions.send(message.sessionId, message.text, message.images, message.requestId), message.requestId);
    if (message.type === "stop-session") return reportRefusal(await sessions.stop(message.sessionId), message.requestId);
    if (message.type === "rename-session") return reportRefusal(await sessions.rename(message.sessionId, message.name), message.requestId);
    if (message.type === "ask-for-output") {
      return reportRefusal(await sessions.ask(message.sessionId, message.kind), message.requestId);
    }
    if (message.type === "answer-output") {
      const { sessionId, outputId, choice, requestId } = message;
      return reportRefusal(await sessions.answer(sessionId, outputId, choice), requestId);
    }
    if (message.type === "machine-name") {
      machineName = message.machineName;
      const savedCredentials = await readCredentials(serverUrl);
      if (savedCredentials) await saveCredentials({ ...savedCredentials, machineName });
      return log.event(`talos: this machine is now called ${machineName}`);
    }
    const change = await changeFolders((folders) => renameFolder(folders, message.folderName, message.newFolderName));
    if ("problem" in change) return log.warn(`talos: couldn't rename a folder: ${change.problem}`);
    log.event(`talos: folder ${message.folderName} is now called ${change.folder.folderName}`);
  };

  // `talos folders add|remove` and `talos sessions start` edit these files from
  // another terminal; this tells the server within a second. Their details are
  // checked, not the folder watched: on Linux a folder watch opens each new
  // file in it, and opening the session runner's sockets fails and crashed
  // talos. It also follows a file replaced whole.
  await mkdir(TALOS_FOLDER, { recursive: true, mode: CREDENTIALS_FOLDER_MODE });
  [FOLDERS_FILE, RECENT_FOLDERS_FILE].forEach((file) =>
    watchFile(file, { interval: FOLDERS_CHECK_MS }, (now, before) => {
      if (now.mtimeMs !== before.mtimeMs) sendFoldersOrWarn();
    }),
  );

  startLocalStatusServer({
    allowedOrigin: serverOrigin,
    readLocalStatus: () => ({ machineName, isConnected: link.isConnected() }),
    log,
  });
  log.event(`talos: starting as ${wantedMachineName}, server ${serverOrigin}`);

  // Workers whose talos command is gone, or past their deadline, are killed.
  const sweepWorkersThenWait = (): void => {
    void sweepWorkers(Date.now())
      .then((swept) => swept.forEach((name) => log.event(`talos: ended leftover worker ${name}`)))
      .catch((error: unknown) => log.warn(`talos: couldn't check the workers (${error})`))
      .finally(() => setTimeout(sweepWorkersThenWait, SWEEP_EVERY_MS));
  };

  sendFoldersOrWarn();
  followRunnerWithRetry();
  reportLoopsThenWait();
  sweepWorkersThenWait();
  // Sessions' usage reports reach it through forwardRunnerEvent, which only
  // runs once the runner is followed, after this.
  const accounts = watchAccounts({
    sessions,
    log,
    tellPage: (notice) => tellPage(notice),
    onChange: (shown, byId) => {
      if (!Bun.deepEquals(byId, sessionAccounts)) {
        sessionAccounts = byId;
        keepSessions();
      }
      const isNothingToSay = shownAccounts === null && shown.accounts.length === 0;
      if (isNothingToSay || Bun.deepEquals(shown, shownAccounts)) return;
      shownAccounts = shown;
      link.keepLatest(ACCOUNTS_LATEST, { type: "accounts", accounts: shown });
    },
  });
};
