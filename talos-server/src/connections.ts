import {
  KEEP_ALIVE_GONE_MS,
  LIMITS,
  batchEntriesBySize,
  encode,
  isIdentifierName,
  isSubfolderPath,
  mergeSessionEntries,
  parseJsonOrNull,
  toSessionName,
  readMachineToServer,
  readPageToServer,
  type AccountsShown,
  type Folder,
  type ImageAnswer,
  type ListingProblem,
  type Logger,
  type MachineSummary,
  type PageToServer,
  type PlaceAnswer,
  type RecentFolder,
  type ServerToMachine,
  type ServerToPage,
  type SessionEntry,
  type SessionSummary,
} from "talos-shared";
import {
  CLOSE_CODES,
  NO_MACHINES_MESSAGE,
  PING_ANSWER_WAIT_MS,
} from "./constants";
import type { MachineRecord, MachinesTable } from "./machines-table";
import type { SignInsTable } from "./sign-ins-table";
import { SERVER_LIMITS } from "./limits";
import { createRelay, steadyNow, type DeviceListView, type RelaySocket, type Who } from "./talos-relay";

export type SocketData =
  // checkedAtMs: when its key check began, so a removal during the check
  // still counts (talos-relay checks it).
  | { role: "machine"; machineId: string; machineName: string; ownerPersonId: string; checkedAtMs: number }
  // checkedAtMs: when its sign-in check began, so a sign-out during the check
  // still counts (talos-relay checks it). signInId and signOutCount: what its
  // session was made under, checked again on each keep-alive tick so a sign
  // out on another server process still closes it.
  | { role: "page"; personId: string; signInId: string; signOutCount: number; displayName: string; expiresAtMs: number; checkedAtMs: number };
type Socket = RelaySocket<SocketData>;
type MachineData = Extract<SocketData, { role: "machine" }>;

// What a machine last told the server about itself. It's kept while the
// machine is offline, so its sessions stay on the page, marked disconnected,
// instead of vanishing every time its connection drops.
// Each is null until it's reported: an empty list would look like a machine
// whose folders were all removed.
export type MachineReport = { folders: Folder[] | null; recentFolders: RecentFolder[] | null; sessions: SessionSummary[] | null; accounts: AccountsShown | null };
const NOTHING_REPORTED: MachineReport = { folders: null, recentFolders: null, sessions: null, accounts: null };

// What a page is waiting to hear back about. An answer has to come from the
// machine it went to, and be for what was asked.
type PendingRequest = { requestId: string; machineId: string; asked: "list" | "start" | "image" | "other"; sessionId?: string; heldAtMs?: number };

// A person only ever sees their own machines.
export const buildMachineSummaries = (
  machines: MachineRecord[],
  reportsByMachineId: ReadonlyMap<string, MachineReport>,
  connectedMachineIds: ReadonlySet<string>,
  personId: string,
  // The machines that have reported their folders on the connection they have now.
  readyMachineIds: ReadonlySet<string> = new Set(),
): MachineSummary[] =>
  machines
    .filter((machine) => machine.ownerPersonId === personId)
    .map(({ machineId, machineName }) => {
      const report = reportsByMachineId.get(machineId);
      return {
        machineId,
        machineName,
        isConnected: connectedMachineIds.has(machineId),
        areFoldersReady: readyMachineIds.has(machineId),
        folders: report?.folders ?? null,
        recentFolders: report?.recentFolders ?? null,
        sessions: report?.sessions ?? null,
        accounts: report?.accounts ?? null,
      };
    })
    .sort((first, second) => first.machineName.localeCompare(second.machineName));

// Which of a person's connected machines a ping goes to: the one asked for
// (only if it's theirs and connected), or all of them.
export const chooseMachinesToPing = (ownConnectedMachineIds: string[], requestedMachineId?: string): string[] => {
  if (!requestedMachineId) return ownConnectedMachineIds;
  return ownConnectedMachineIds.filter((machineId) => machineId === requestedMachineId);
};

// A new session is named what was typed, or after the folder it starts in.
export const chooseSessionName = (typedName: string | undefined, subfolderName: string | undefined, folderName: string): string =>
  toSessionName(typedName ?? "") || toSessionName(subfolderName ?? "") || folderName;

const identifySocket = (data: SocketData): Who =>
  data.role === "machine"
    ? { kind: "device", deviceId: data.machineId, owner: data.ownerPersonId, checkedAtMs: data.checkedAtMs }
    : { kind: "viewer", owner: data.personId, expiresAtMs: data.expiresAtMs, checkedAtMs: data.checkedAtMs };

const machineListMessage = (personId: string, machines: MachineRecord[], view: DeviceListView<MachineReport>): string => {
  // The machines that have reported their folders on the connection they have now.
  const readyMachineIds = new Set([...view.liveReports].flatMap(([machineId, { folders }]) => (folders ? [machineId] : [])));
  const machineSummaries = buildMachineSummaries(machines, view.shownReports, view.connectedDeviceIds, personId, readyMachineIds);
  return encode<ServerToPage>({ type: "machines", machines: machineSummaries });
};

const CANT_SEND_MESSAGE = "That message can't be sent";

// Not a page's ping, so its answer only says talos is there.
const KEEP_ALIVE_PING_ID = "keep-alive";

// The owner answered a decision in one of their sessions: the session, its
// question, the choice's text and who they are.
export type DecisionAnswered = (ownerPersonId: string, sessionId: string, question: string, answer: string, by: string) => Promise<void>;

// Talos's half of the server's live hub: it reads what machines and pages
// send, and tells talos-relay what to send, keep and remember.
export const createConnections = (
  machinesTable: MachinesTable,
  findSignIn: SignInsTable["findSignIn"],
  log: Logger,
  relayCoalesceMs: number = SERVER_LIMITS.machineListRelayCoalesceMs,
  onDecisionAnswered: DecisionAnswered = async () => {},
) => {
  // At most one unanswered ping per machine, so a flood of pings from a page
  // can't grow this map or make each ping scan a big one.
  const pendingPingByMachineId = new Map<string, { pingId: string; sentAtMs: number }>();
  // Starts sent to a machine and not yet reported, by session id, with when,
  // for the cap on starts waiting at once. A report that lists one ends its
  // wait; one the machine never reports (it refused the start) lapses.
  const startingByMachine = new Map<string, Map<string, number>>();
  const waitingStarts = (machineId: string, nowMs: number): Map<string, number> =>
    new Map([...(startingByMachine.get(machineId) ?? [])].filter(([, atMs]) => nowMs - atMs < SERVER_LIMITS.startingWaitMs));

  // One socket's problem stays that socket's problem: an error here would
  // otherwise stop the whole server, and every machine and page with it.
  const reportSocketError = (socket: Socket, error: unknown) =>
    log.warn(`a ${socket.data.role} socket's message failed: ${error instanceof Error ? error.message : error}`);

  // Each sign-in is read once, however many pages it has open.
  const findSignedOutPages = async (pageSockets: Socket[]): Promise<Socket[]> => {
    const pages = pageSockets.flatMap((socket) => (socket.data.role === "page" ? [{ socket, page: socket.data }] : []));
    const signInIds = [...new Set(pages.map(({ page }) => page.signInId))];
    const signIns = new Map(await Promise.all(signInIds.map(async (signInId) => [signInId, await findSignIn(signInId)] as const)));
    return pages
      .filter(({ page }) => {
        const signIn = signIns.get(page.signInId);
        return !signIn || (signIn.signOutCount ?? 0) !== page.signOutCount;
      })
      .map(({ socket }) => socket);
  };

  // A machine removed on another server process (as during a deploy) is cut
  // off here too.
  const findRemovedMachines = async (machineSockets: Socket[]): Promise<Socket[]> => {
    const isRemoved = await Promise.all(
      machineSockets.map(async ({ data }) => data.role === "machine" && !(await machinesTable.findMachine(data.machineId))),
    );
    return machineSockets.filter((_, index) => isRemoved[index]);
  };

  const relay = createRelay<SocketData, MachineRecord, MachineReport, PendingRequest, SessionEntry>({
    identify: identifySocket,
    nothingReported: NOTHING_REPORTED,
    // shortcut: a second server instance (a deploy's overlap) doesn't see the
    // other's writes until it reads again; share the list if it ever runs more
    // than one instance.
    readDevices: machinesTable.listOwnMachines,
    deviceListMessage: machineListMessage,
    mergeFeed: (kept, added) => mergeSessionEntries(kept, added, LIMITS.maxEntriesKept),
    onDeviceMessage: (socket, raw) => {
      if (socket.data.role === "machine") handleMachineMessage(socket, socket.data, raw);
    },
    onViewerMessage: (socket, raw) => {
      if (socket.data.role === "page") handlePageMessage(socket, socket.data.personId, socket.data.displayName, raw);
    },
    onDeviceConnected: ({ data }) => {
      if (data.role === "machine") log.event(`machine connected: "${data.machineName}"`);
    },
    onDeviceDisconnected: ({ data }) => {
      if (data.role !== "machine") return;
      pendingPingByMachineId.delete(data.machineId);
      startingByMachine.delete(data.machineId);
      log.event(`machine disconnected: "${data.machineName}"`);
    },
    onViewerOpened: (socket) => {
      if (socket.data.role !== "page") return;
      log.detail(`${socket.data.displayName} connected to the live updates`);
      sendKeptEntries(socket, socket.data.personId);
    },
    onViewerClosed: ({ data }) => {
      if (data.role === "page") log.detail(`${data.displayName} closed the page`);
    },
    onError: reportSocketError,
    onDeviceListFailed: (personId, error) => log.warn(`couldn't send ${personId}'s machine list: ${error}`),
    // Machines also get a ping of talos's own, which talos answers and which
    // tells talos the server is still there.
    deviceKeepAliveText: encode<ServerToMachine>({ type: "ping", id: KEEP_ALIVE_PING_ID }),
    recheckViewers: {
      findSignedOut: findSignedOutPages,
      onFailed: (error) => log.warn(`couldn't check open pages' sign-ins: ${error}`),
    },
    recheckDevices: {
      findRemoved: findRemovedMachines,
      onFailed: (error) => log.warn(`couldn't check connected machines are still there: ${error}`),
    },
    closes: {
      replaced: { code: CLOSE_CODES.machineReplaced, reason: "replaced by a newer connection" },
      removed: { code: CLOSE_CODES.machineRemoved, reason: "removed from the page" },
      signedOut: { code: CLOSE_CODES.signedOut, reason: "signed out" },
      expired: { code: CLOSE_CODES.sessionExpired, reason: "session expired" },
      silent: { code: CLOSE_CODES.silent, reason: "heard nothing for too long" },
      tooFarBehind: { code: CLOSE_CODES.tooFarBehind, reason: "too far behind" },
    },
    limits: {
      silentAfterMs: KEEP_ALIVE_GONE_MS,
      budgetWindowMs: LIMITS.socketIngressWindowMs,
      maxMessagesPerWindow: SERVER_LIMITS.maxSocketMessagesPerWindow,
      maxBytesPerWindow: LIMITS.maxSocketIngressBytes,
      maxWaitingViewerBytes: SERVER_LIMITS.maxWaitingPageBytes,
      maxRequestsPerViewer: SERVER_LIMITS.maxPendingRequestsPerPage,
      deviceListCoalesceMs: relayCoalesceMs,
    },
  });

  const sendToPage = (pageSocket: Socket, message: ServerToPage) => relay.sendToViewer(pageSocket, encode(message));
  const sendToOwnerPages = (personId: string, message: ServerToPage) => relay.sendToViewers(personId, encode(message));
  const sendToMachine = (machineId: string, message: ServerToMachine) => relay.sendToDevice(machineId, encode(message));
  const connectedMachine = (machineId: string): MachineData | undefined => {
    const data = relay.deviceData(machineId);
    return data?.role === "machine" ? data : undefined;
  };

  // Answers are kept by the page that sent the request; one that doesn't match
  // what was asked, or comes from another machine, is left for the real answer.
  const takeRequest = (machine: MachineData, id: string, asked: PendingRequest["asked"], sessionId?: string): (PendingRequest & { pageSocket: Socket }) | null => {
    const isAnswer = (request: PendingRequest) =>
      request.machineId === machine.machineId && request.asked === asked && (sessionId === undefined || request.sessionId === sessionId);
    const taken = relay.takeRequest(machine.ownerPersonId, id, isAnswer);
    return taken && { pageSocket: taken.viewer, ...taken.request };
  };

  // A page that just opened gets every kept entry of the person's sessions,
  // offline machines' too. Their list comes from the last table read, or, if
  // that failed, from the machines connected now.
  const sendKeptEntries = (pageSocket: Socket, personId: string) => {
    const machineIds = relay.deviceList(personId)?.map(({ machineId }) => machineId) ?? relay.connectedDeviceIds(personId);
    machineIds.forEach((machineId) => {
      relay.shownReport(machineId)?.sessions?.forEach(({ sessionId }) => {
        // In batches: a session's whole kept history can be tens of MB, and one
        // message that big can be dropped, hiding the session from the page.
        batchEntriesBySize(relay.feed(machineId, sessionId), LIMITS.maxEntriesBatchBytes).forEach((batch) =>
          sendToPage(pageSocket, { type: "session-entries", machineId, sessionId, entries: batch.entries }),
        );
      });
    });
  };

  // Updates a connected machine's name in place, and tells talos on that
  // machine so its own name and folder identifiers stay right.
  const renameConnectedMachine = (machineId: string, machineName: string): void => {
    if (!connectedMachine(machineId)) return;
    relay.updateDevice(machineId, (data) => ({ ...data, machineName }));
    sendToMachine(machineId, { type: "machine-name", machineName });
  };

  // False when the machine is offline: only the machine itself can change its folders.
  const sendFolderRename = (machineId: string, folderName: string, newFolderName: string): boolean =>
    sendToMachine(machineId, { type: "rename-folder", folderName, newFolderName });

  const handlePing = (pageSocket: Socket, personId: string, displayName: string, requestedMachineId?: string) => {
    const targetMachineIds = chooseMachinesToPing(relay.connectedDeviceIds(personId), requestedMachineId);
    if (targetMachineIds.length === 0) {
      log.detail(`${displayName} pressed Ping, but no matching machine of theirs is connected`);
      sendToPage(pageSocket, { type: "error", message: NO_MACHINES_MESSAGE });
      return;
    }
    log.detail(`${displayName} pinged ${targetMachineIds.length} machine(s)`);
    const nowMs = steadyNow();
    targetMachineIds.forEach((machineId) => {
      const pending = pendingPingByMachineId.get(machineId);
      const isStillWaiting = pending !== undefined && nowMs - pending.sentAtMs < PING_ANSWER_WAIT_MS;
      if (isStillWaiting) return;
      const pingId = crypto.randomUUID();
      pendingPingByMachineId.set(machineId, { pingId, sentAtMs: nowMs });
      sendToMachine(machineId, { type: "ping", id: pingId });
    });
  };

  // Lists and starts: the folder has to be one the machine has reported, at the
  // path the page saw. Only the machine decides about the path itself. Every
  // problem is answered with a fixed code, and no subfolder is ever logged.
  const handlePlaceRequest = (
    pageSocket: Socket,
    personId: string,
    displayName: string,
    message: Extract<PageToServer, { type: "list-subfolders" | "start-session" }>,
  ): void => {
    const { machineId, place, requestId } = message;
    const isStart = message.type === "start-session";
    const refuse = (problem: ListingProblem) =>
      sendToPage(pageSocket, isStart ? { type: "start-failed", requestId, problem } : { type: "subfolders", requestId, problem });
    const machine = connectedMachine(machineId);
    if (machine?.ownerPersonId !== personId) return refuse("offline");
    if (!isIdentifierName(place.folderName) || !isSubfolderPath(place.subfolderPath)) return refuse("invalid");
    const report = relay.liveReport(machineId);
    if (!report?.folders || (isStart && !report.sessions)) return refuse("not-ready");
    if (!report.folders.some(({ folderName, path }) => folderName === place.folderName && path === place.folderPath)) return refuse("not-allowed");

    if (!isStart) {
      const { search, after, isAhead } = message;
      const id = relay.rememberRequest(pageSocket, { requestId, machineId, asked: "list" });
      const isSent = sendToMachine(machineId, { type: "list-subfolders", place, ...(search && { search }), ...(after && { after }), ...(isAhead && { isAhead }), requestId: id });
      if (!isSent) refuse("failed");
      return;
    }

    const nowMs = steadyNow();
    const started = waitingStarts(machineId, nowMs);
    if (started.size >= SERVER_LIMITS.maxStartingSessions) return refuse("busy");
    const sessionId = crypto.randomUUID();
    const name = chooseSessionName(message.name, place.subfolderPath.at(-1), place.folderName);
    startingByMachine.set(machineId, new Map([...started, [sessionId, nowMs]]));
    // Not its name: that can be a subfolder's, which is never logged.
    log.event(`${displayName} started session "${sessionId}" in "${place.folderName}" on "${machine.machineName}"`);
    const id = relay.rememberRequest(pageSocket, { requestId, machineId, asked: "start", sessionId, heldAtMs: nowMs });
    if (sendToMachine(machineId, { type: "start-session", place, sessionId, name, requestId: id })) return;
    // It never reached the machine, so its place under the cap is free again.
    startingByMachine.get(machineId)?.delete(sessionId);
    refuse("failed");
  };

  // Answers go only to the page that asked; one nobody is waiting for is dropped.
  const handlePlaceAnswer = (machine: MachineData, answer: PlaceAnswer) => {
    const asked = answer.type === "subfolders" ? "list" : "start";
    const request = takeRequest(machine, answer.requestId, asked, answer.type === "session-started" ? answer.sessionId : undefined);
    if (!request) return;
    // Its place under the cap is free again only if it surely didn't start, and only this start's.
    const held = startingByMachine.get(machine.machineId);
    const isRefused = answer.type === "start-failed" && answer.problem !== "unknown";
    if (isRefused && request.sessionId && held?.get(request.sessionId) === request.heldAtMs) held?.delete(request.sessionId);
    sendToPage(request.pageSocket, { ...answer, requestId: request.requestId });
  };

  // Only for a session the machine reported. The image is never logged or kept.
  const handleImageRequest = (pageSocket: Socket, personId: string, { machineId, sessionId, imageId, requestId }: Extract<PageToServer, { type: "read-image" }>): void => {
    const refuse = (problem: string) => sendToPage(pageSocket, { type: "image", requestId, problem });
    if (connectedMachine(machineId)?.ownerPersonId !== personId) return refuse("That machine isn't connected");
    const isReported = relay.liveReport(machineId)?.sessions?.some((session) => session.sessionId === sessionId);
    if (!isReported) return refuse("That session isn't running");
    const id = relay.rememberRequest(pageSocket, { requestId, machineId, asked: "image" });
    if (!sendToMachine(machineId, { type: "read-image", sessionId, imageId, requestId: id })) refuse(CANT_SEND_MESSAGE);
  };

  const handleImageAnswer = (machine: MachineData, answer: ImageAnswer): void => {
    const request = takeRequest(machine, answer.requestId, "image");
    if (request) sendToPage(request.pageSocket, { ...answer, requestId: request.requestId });
  };

  // Session commands go only to the person's own, connected machine, and
  // only for folders and sessions that machine reported.
  const handleSessionCommand = (
    pageSocket: Socket,
    personId: string,
    displayName: string,
    message: Exclude<PageToServer, { type: "ping" | "list-subfolders" | "start-session" | "read-image" }>,
  ) => {
    const pageRequest = message.requestId ? { requestId: message.requestId } : {};
    const sendProblem = (problem: string) => sendToPage(pageSocket, { type: "error", message: problem, ...pageRequest });
    const { machineId } = message;
    const machine = connectedMachine(machineId);
    // The machine gets an id of the relay's own, so a page can't name another's
    // request. Made only as it's sent, so a request turned down here takes no room.
    const forwarded = () => (message.requestId ? { requestId: relay.rememberRequest(pageSocket, { requestId: message.requestId, machineId, asked: "other" }) } : {});
    const report = relay.liveReport(machineId);
    if (!machine || machine.ownerPersonId !== personId || !report) return sendProblem("That machine isn't connected");
    const { machineName } = machine;
    // Bun drops a message to a machine whose socket is backed up too far.
    const send = (command: ServerToMachine) => {
      if (!sendToMachine(machineId, command)) sendProblem(CANT_SEND_MESSAGE);
    };
    // The whole machine's, so it names no session.
    if (message.type === "set-handoff-settings") {
      log.event(`${displayName} changed when sessions hand off on "${machineName}"`);
      return send({ type: "set-handoff-settings", settings: message.settings, ...forwarded() });
    }

    const sessionIds = (report.sessions ?? []).map((session) => session.sessionId);

    if (!sessionIds.includes(message.sessionId)) return sendProblem("That session isn't running");

    if (message.type === "stop-session") {
      log.event(`${displayName} stopped session "${message.sessionId}" on "${machineName}"`);
      return send({ type: "stop-session", sessionId: message.sessionId, ...forwarded() });
    }

    if (message.type === "rename-session") {
      const { sessionId, name } = message;
      log.event(`${displayName} renamed session "${sessionId}" on "${machineName}"`);
      return send({ type: "rename-session", sessionId, name, ...forwarded() });
    }

    if (message.type === "answer-permission") {
      const { sessionId, toolUseId, isAllowed } = message;
      log.detail(`${displayName} ${isAllowed ? "allowed" : "denied"} a tool in session "${sessionId}" on "${machineName}"`);
      return send({ type: "answer-permission", sessionId, toolUseId, isAllowed, ...forwarded() });
    }

    if (message.type === "answer-questions") {
      const { sessionId, toolUseId, answers } = message;
      log.detail(`${displayName} answered Claude's questions in session "${sessionId}" on "${machineName}"`);
      return send({ type: "answer-questions", sessionId, toolUseId, answers, ...forwarded() });
    }

    if (message.type === "set-reply-level") {
      const { sessionId, level } = message;
      log.event(`${displayName} set session "${sessionId}"'s reply length to ${level} on "${machineName}"`);
      return send({ type: "set-reply-level", sessionId, level, ...forwarded() });
    }

    if (message.type === "interrupt-session") {
      log.event(`${displayName} interrupted session "${message.sessionId}" on "${machineName}"`);
      return send({ type: "interrupt-session", sessionId: message.sessionId, ...forwarded() });
    }

    if (message.type === "hand-off-session") {
      log.event(`${displayName} handed off session "${message.sessionId}" on "${machineName}"`);
      return send({ type: "hand-off-session", sessionId: message.sessionId, ...forwarded() });
    }

    if (message.type === "save-loop") {
      const { sessionId, change } = message;
      log.event(`${displayName} saved session "${sessionId}"'s loop (${change.action}) on "${machineName}"`);
      return send({ type: "save-loop", sessionId, change, ...forwarded() });
    }

    if (message.type === "stop-loop") {
      log.event(`${displayName} stopped session "${message.sessionId}"'s loop on "${machineName}"`);
      return send({ type: "stop-loop", sessionId: message.sessionId, ...forwarded() });
    }

    if (message.type === "send-waiting-now") {
      const { sessionId, messageId } = message;
      log.event(`${displayName} sent a waiting message now in session "${sessionId}" on "${machineName}"`);
      return send({ type: "send-waiting-now", sessionId, messageId, ...forwarded() });
    }

    if (message.type === "ask-for-output") {
      const { sessionId, kind } = message;
      log.detail(`${displayName} asked session "${sessionId}" on "${machineName}" for a ${kind}`);
      return send({ type: "ask-for-output", sessionId, kind, ...forwarded() });
    }

    if (message.type === "answer-output") {
      const { sessionId, outputId, choice } = message;
      log.detail(`${displayName} answered a question in session "${sessionId}" on "${machineName}"`);
      send({ type: "answer-output", sessionId, outputId, choice, ...forwarded() });
      // A manager's decision can carry one of its board's questions.
      const session = report.sessions?.find((each) => each.sessionId === sessionId);
      const decision = session?.manager === undefined ? null : session.openOutputs.find((output) => output.id === outputId && output.kind === "decision");
      const question = decision?.fields.question;
      const choices: unknown = decision?.fields.choices;
      const chosen: unknown = Array.isArray(choices) ? choices[choice] : undefined;
      if (typeof question !== "string" || typeof chosen !== "string") return;
      void onDecisionAnswered(personId, sessionId, question, chosen, displayName).catch((error: unknown) => log.warn(`couldn't answer the board's question from session "${sessionId}": ${error}`));
      return;
    }

    const text = message.text.trim();
    const images = message.images ?? [];
    if (!text && images.length === 0) return sendProblem(CANT_SEND_MESSAGE);
    log.detail(`${displayName} sent a message to session "${message.sessionId}" on "${machineName}"`);
    send({ type: "send-to-session", sessionId: message.sessionId, text, images, ...forwarded() });
  };

  const handlePageMessage = (pageSocket: Socket, personId: string, displayName: string, rawMessage: string | Buffer) => {
    const message = readPageToServer(parseJsonOrNull(String(rawMessage)));
    if (!message) {
      // Told, not only logged, so the page doesn't wait forever on a message
      // (like one over the text limit) that never went anywhere.
      sendToPage(pageSocket, { type: "error", message: "That couldn't be sent" });
      return log.warn(`${displayName}'s page sent a message the server can't read`);
    }
    if (message.type === "ping") return handlePing(pageSocket, personId, displayName, message.machineId);
    if (message.type === "list-subfolders" || message.type === "start-session") return handlePlaceRequest(pageSocket, personId, displayName, message);
    if (message.type === "read-image") return handleImageRequest(pageSocket, personId, message);
    handleSessionCommand(pageSocket, personId, displayName, message);
  };

  const handleSessions = (machine: MachineData, socket: Socket, sessions: SessionSummary[]) => {
    // A session that's gone takes its kept entries with it.
    const liveNames = new Set(sessions.map(({ sessionId }) => sessionId));
    relay.feedNames(machine.machineId).filter((sessionId) => !liveNames.has(sessionId)).forEach((sessionId) => relay.endFeed(machine.machineId, sessionId));
    log.detail(`"${machine.machineName}" has ${sessions.length} session(s)`);
    const stillStarting = [...waitingStarts(machine.machineId, steadyNow())].filter(([sessionId]) => !liveNames.has(sessionId));
    startingByMachine.set(machine.machineId, new Map(stillStarting));
    relay.keepReport(socket, { sessions });
  };

  // Only for a session the machine says it has, so a machine can't fill the
  // server's memory with entries for made-up sessions.
  const handleSessionEntries = (machine: MachineData, sessionId: string, entries: SessionEntry[]) => {
    const hasSession = relay.liveReport(machine.machineId)?.sessions?.some((session) => session.sessionId === sessionId);
    if (!hasSession) return log.warn(`"${machine.machineName}" sent entries for a session it doesn't have`);
    relay.keepFeed(machine.machineId, sessionId, entries);
    log.detail(`session "${sessionId}" on "${machine.machineName}" has ${entries.length} new or changed entries`);
    sendToOwnerPages(machine.ownerPersonId, { type: "session-entries", machineId: machine.machineId, sessionId, entries });
  };

  const handlePong = (machine: MachineData, pingId: string) => {
    const pending = pendingPingByMachineId.get(machine.machineId);
    if (pending?.pingId !== pingId) return;
    pendingPingByMachineId.delete(machine.machineId);
    const roundTripMs = steadyNow() - pending.sentAtMs;
    log.detail(`pong from "${machine.machineName}" in ${roundTripMs} ms`);
    const { machineId, machineName } = machine;
    sendToOwnerPages(machine.ownerPersonId, { type: "pong", machineId, machineName, roundTripMs });
  };

  const handleMachineMessage = (socket: Socket, machine: MachineData, rawMessage: string | Buffer) => {
    const message = readMachineToServer(parseJsonOrNull(String(rawMessage)));
    if (!message) return log.warn(`"${machine.machineName}" sent a message the server can't read`);
    if (message.type === "pong") return handlePong(machine, message.id);
    if (message.type === "sessions") return handleSessions(machine, socket, message.sessions);
    if (message.type === "session-entries") return handleSessionEntries(machine, message.sessionId, message.entries);
    if (message.type === "accounts") {
      // Only a count: usage and account names stay off the log.
      log.detail(`"${machine.machineName}" has ${message.accounts.accounts.length} account(s)`);
      return relay.keepReport(socket, { accounts: message.accounts });
    }
    if (message.type === "message-returned") {
      // Back to the page that sent it, for its message box; with no request
      // to go by, to all the owner's pages.
      const { sessionId, text } = message;
      const returned = { type: "message-returned" as const, machineId: machine.machineId, sessionId, text };
      const request = message.requestId ? takeRequest(machine, message.requestId, "other") : null;
      if (!request) return sendToOwnerPages(machine.ownerPersonId, returned);
      return sendToPage(request.pageSocket, { ...returned, requestId: request.requestId });
    }
    if (message.type === "error") {
      const problem = `${machine.machineName}: ${message.message}`;
      // Shown on the page whose request it was, if the machine names one;
      // otherwise on all the owner's pages.
      const request = message.requestId ? takeRequest(machine, message.requestId, "other") : null;
      if (!request) return sendToOwnerPages(machine.ownerPersonId, { type: "error", message: problem });
      return sendToPage(request.pageSocket, { type: "error", message: problem, requestId: request.requestId });
    }
    if (message.type === "image") return handleImageAnswer(machine, message);
    if (message.type !== "folders") return handlePlaceAnswer(machine, message);
    log.detail(`"${machine.machineName}" has ${message.folders.length} folder(s)`);
    relay.keepReport(socket, { folders: message.folders, recentFolders: message.recentFolders });
  };

  return {
    websocketHandlers: relay.websocketHandlers,
    pingAllSockets: relay.pingAll,
    disconnectPersonPages: relay.signOut,
    sendMachineListToPages: relay.refreshDeviceList,
    disconnectMachine: relay.removeDevice,
    renameConnectedMachine,
    sendFolderRename,
  };
};

export type Connections = ReturnType<typeof createConnections>;
