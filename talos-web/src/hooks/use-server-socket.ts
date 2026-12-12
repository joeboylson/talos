import { useCallback, useEffect, useRef, useState } from "react";
import { RECONNECT_DELAY_MS, SERVER_ROUTES, WS_CLOSE_CODES, decode, encode, type HandoffSettings, type LoopChange, type PageToServer, type QuestionAnswer, type ServerToPage } from "talos-shared";
import { fetchCurrentUser } from "@/api";
import { LIST_WAIT_MS, LOST_SEND_CHECK_MS, START_ROW_WAIT_MS, START_WAIT_MS } from "@/constants";
import { NO_FOLDER_LISTS, beginAsk, dropRequests, giveUpAsk, listKey, nextAhead, retryAsk, retryWaitMs, type ListAsk, type ListRequest, type PlaceTarget } from "@/folder-lists";
import { useTimerEach } from "@/hooks/use-timer-each";
import { createImageLoader } from "@/image-loader";
import type { PreparedImage } from "@/images";
import { beginStart, failUnsent, forgetStart, giveUpStart, loseAnswers, watchStart } from "@/session-starts";
import { EMPTY_PAGE_STATE, addWaitingPrompt, applyOnPage, droppedPreviewUrls, forgetReturned, markWaitingUnconfirmed, returnLostPrompts, type PageState } from "@/page-state";

// The page's live line to the server: the person's machines as they connect
// and disconnect, each machine's latest ping reply, and each session's
// entries as they happen. Reconnects if it drops.
// A socket that isn't open drops what's sent (or, while connecting, throws),
// so nothing is sent then, and the caller hears it wasn't.
export const sendIfOpen = (socket: Pick<WebSocket, "readyState" | "send"> | null, text: string): boolean => {
  if (socket?.readyState !== WebSocket.OPEN) return false;
  socket.send(text);
  return true;
};
const NOT_CONNECTED = "Not connected; try again once it's back";
const startRowWaitMs = () => START_ROW_WAIT_MS;

export const useServerSocket = () => {
  const [pageState, setPageState] = useState<PageState>(EMPTY_PAGE_STATE);
  const [isConnected, setIsConnected] = useState(false);
  const socketRef = useRef<WebSocket | null>(null);
  // The requests sent from the page now shown; see leavePage.
  const pageRequests = useRef(new Set<string>());

  const [imageLoader] = useState(() =>
    createImageLoader((session, imageId, requestId) => sendIfOpen(socketRef.current, encode<PageToServer>({ type: "read-image", ...session, imageId, requestId }))),
  );

  // A waiting message's image previews are freed once it's gone from the page.
  const lastPageState = useRef<PageState>(EMPTY_PAGE_STATE);
  useEffect(() => {
    droppedPreviewUrls(lastPageState.current, pageState).forEach((url) => URL.revokeObjectURL(url));
    lastPageState.current = pageState;
  }, [pageState]);

  useEffect(() => {
    let isStopped = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;

    const connect = () => {
      const socketScheme = location.protocol === "https:" ? "wss" : "ws";
      const socket = new WebSocket(`${socketScheme}://${location.host}${SERVER_ROUTES.pageSocket}`);
      socketRef.current = socket;
      // The server sends every kept entry again on each new connection; they
      // merge into what's shown, so a reconnect doesn't blank the conversation.
      let hasOpened = false;
      let hasMachineList = false;
      socket.onopen = () => {
        hasOpened = true;
        setIsConnected(true);
      };
      socket.onmessage = (event) => {
        const message = decode<ServerToPage>(event.data);
        if (message?.type === "image") return imageLoader.takeAnswer(message);
        if (message) setPageState((current) => applyOnPage(current, message, pageRequests.current));
        if (message?.type !== "machines" || hasMachineList) return;
        hasMachineList = true;
        setTimeout(() => setPageState(returnLostPrompts), LOST_SEND_CHECK_MS);
      };
      socket.onclose = ({ code }) => {
        setIsConnected(false);
        imageLoader.dropAll();
        const isSignedOut = code === WS_CLOSE_CODES.signedOut || code === WS_CLOSE_CODES.sessionExpired;
        setPageState((current) => ({
          ...markWaitingUnconfirmed(current),
          folderLists: isSignedOut ? NO_FOLDER_LISTS : dropRequests(current.folderLists),
          starts: loseAnswers(current.starts),
        }));
        if (isStopped) return;
        reconnectTimer = setTimeout(connect, RECONNECT_DELAY_MS);
        // Signed out while it wasn't connected (a phone asleep), so it never
        // heard: start afresh, with nothing kept. Any other failure is only
        // being offline, so it just tries again.
        if (!hasOpened) fetchCurrentUser().then((user) => user === null && location.reload(), () => {});
      };
    };

    connect();
    return () => {
      isStopped = true;
      clearTimeout(reconnectTimer);
      socketRef.current?.close();
    };
  }, [imageLoader]);

  const setNotice = useCallback((notice: string | null) => setPageState((current) => ({ ...current, notice })), []);

  // A notice belongs to the page it came up on, and so do refusals still on
  // their way.
  const leavePage = useCallback(() => {
    pageRequests.current = new Set();
    setNotice(null);
  }, [setNotice]);

  // Each session command carries an id of its own, so a refusal comes back to
  // this page only, and names what it refused. False when it wasn't sent.
  const send = useCallback(
    (message: Exclude<PageToServer, { type: "list-subfolders" | "start-session" | "read-image" }>, requestId: string = crypto.randomUUID()): boolean => {
      const isSent = sendIfOpen(socketRef.current, encode(message.type === "ping" ? message : { ...message, requestId }));
      if (isSent) pageRequests.current.add(requestId);
      setNotice(isSent ? null : NOT_CONNECTED);
      return isSent;
    },
    [setNotice],
  );

  const ping = useCallback((machineId?: string) => send({ type: "ping", machineId }), [send]);

  // Lists and starts show how they went where they were asked for, so they
  // don't go through send, which clears the notice.
  const sendList = useCallback(
    ({ target, search, after, isAhead }: ListAsk, requestId: string) =>
      sendIfOpen(
        socketRef.current,
        encode<PageToServer>({ type: "list-subfolders", ...target, ...(search && { search }), ...(after && { after }), ...(isAhead && { isAhead }), requestId }),
      ),
    [],
  );

  const askForList = useCallback(
    (ask: ListAsk) => {
      const id = crypto.randomUUID();
      const key = listKey(ask.target, ask.search);
      const giveUp = () => setPageState((current) => ({ ...current, folderLists: giveUpAsk(current.folderLists, key, id) }));
      setPageState((current) => ({ ...current, folderLists: beginAsk(current.folderLists, ask, id) }));
      if (!sendList(ask, id)) return giveUp();
      setTimeout(giveUp, LIST_WAIT_MS);
    },
    [sendList],
  );

  const { folderLists, machines } = pageState;
  const waitingLists = Object.values(folderLists.requests).filter(({ retryFor }) => retryFor !== null);
  const retryList = useCallback(
    (request: ListRequest) => {
      if (!sendList(request, request.requestId)) return;
      setPageState((current) => ({ ...current, folderLists: retryAsk(current.folderLists, listKey(request.target, request.search), request.requestId) }));
    },
    [sendList],
  );
  useTimerEach(waitingLists, retryWaitMs, retryList);

  // The places on screen whose lists are loaded ahead, one layer and no further.
  const [aheadTargets, setAheadTargets] = useState<readonly PlaceTarget[]>([]);
  useEffect(() => {
    if (!isConnected) return;
    const reachable = aheadTargets.filter(({ machineId }) => machines?.some((machine) => machine.machineId === machineId && machine.isConnected && machine.areFoldersReady));
    nextAhead(folderLists, reachable).forEach((target) => askForList({ target, search: "", isAhead: true }));
  }, [aheadTargets, askForList, folderLists, isConnected, machines]);

  // One press, one request. Its id comes back, to follow how it goes.
  const startSession = useCallback((target: PlaceTarget, name?: string): string => {
    const requestId = crypto.randomUUID();
    setPageState((current) => ({ ...current, starts: beginStart(current.starts, requestId, target) }));
    const isSent = sendIfOpen(socketRef.current, encode<PageToServer>({ type: "start-session", ...target, ...(name && { name }), requestId }));
    if (!isSent) setPageState((current) => ({ ...current, starts: failUnsent(current.starts, requestId) }));
    else setTimeout(() => setPageState((current) => ({ ...current, starts: giveUpStart(current.starts, requestId, "starting") })), START_WAIT_MS);
    return requestId;
  }, []);

  // Started, but its session hasn't shown up: it may have ended at once.
  const startedIds = Object.values(pageState.starts).filter(({ phase }) => phase === "started").map(({ requestId }) => requestId);
  const giveUpStarted = useCallback((requestId: string) => setPageState((current) => ({ ...current, starts: giveUpStart(current.starts, requestId, "started") })), []);
  useTimerEach(startedIds, startRowWaitMs, giveUpStarted);

  const watchSessionStart = useCallback(
    (requestId: string, isWatched: boolean) => setPageState((current) => ({ ...current, starts: watchStart(current.starts, requestId, isWatched) })),
    [],
  );
  const forgetSessionStart = useCallback((requestId: string) => setPageState((current) => ({ ...current, starts: forgetStart(current.starts, requestId) })), []);

  const sendToSession = useCallback(
    (machineId: string, sessionId: string, text: string, images: PreparedImage[]) => {
      const imagePreviewUrls = images.map(({ previewUrl }) => previewUrl);
      const requestId = crypto.randomUUID();
      const sentImages = images.map(({ mediaType, dataBase64 }) => ({ mediaType, dataBase64 }));
      const isSent = send({ type: "send-to-session", machineId, sessionId, text, images: sentImages }, requestId);
      if (isSent) setPageState((current) => addWaitingPrompt(current, machineId, sessionId, text, imagePreviewUrls, requestId, sentImages));
      return isSent;
    },
    [send],
  );

  const answerPermission = useCallback(
    (machineId: string, sessionId: string, toolUseId: string, isAllowed: boolean) =>
      send({ type: "answer-permission", machineId, sessionId, toolUseId, isAllowed }),
    [send],
  );

  const answerQuestions = useCallback(
    (machineId: string, sessionId: string, toolUseId: string, answers: QuestionAnswer[]) =>
      send({ type: "answer-questions", machineId, sessionId, toolUseId, answers }),
    [send],
  );

  const setReplyLevel = useCallback(
    (machineId: string, sessionId: string, level: number) => send({ type: "set-reply-level", machineId, sessionId, level }),
    [send],
  );

  const interruptSession = useCallback(
    (machineId: string, sessionId: string) => send({ type: "interrupt-session", machineId, sessionId }),
    [send],
  );

  const sendWaitingNow = useCallback(
    (machineId: string, sessionId: string, messageId: string) => send({ type: "send-waiting-now", machineId, sessionId, messageId }),
    [send],
  );

  const handOffSession = useCallback(
    (machineId: string, sessionId: string) => send({ type: "hand-off-session", machineId, sessionId }),
    [send],
  );

  const setHandoffSettings = useCallback(
    (machineId: string, settings: HandoffSettings) => send({ type: "set-handoff-settings", machineId, settings }),
    [send],
  );

  const saveLoop = useCallback(
    (machineId: string, sessionId: string, change: LoopChange) => send({ type: "save-loop", machineId, sessionId, change }),
    [send],
  );

  const stopLoop = useCallback((machineId: string, sessionId: string) => send({ type: "stop-loop", machineId, sessionId }), [send]);

  const takeReturned = useCallback((key: string) => setPageState((current) => forgetReturned(current, key)), []);

  const stopSession = useCallback(
    (machineId: string, sessionId: string) => send({ type: "stop-session", machineId, sessionId }),
    [send],
  );

  // Returns false if the rename wasn't sent (nothing's connected).
  const renameSession = useCallback(
    (machineId: string, sessionId: string, name: string) => send({ type: "rename-session", machineId, sessionId, name }),
    [send],
  );

  const askForUpdate = useCallback(
    (machineId: string, sessionId: string) => send({ type: "ask-for-output", machineId, sessionId, kind: "status" }),
    [send],
  );

  const answerOutput = useCallback(
    (machineId: string, sessionId: string, outputId: string, choice: number) =>
      send({ type: "answer-output", machineId, sessionId, outputId, choice }),
    [send],
  );

  return {
    ...pageState,
    setNotice,
    leavePage,
    isConnected,
    ping,
    askForList,
    setAheadTargets,
    startSession,
    watchSessionStart,
    forgetSessionStart,
    sendToSession,
    interruptSession,
    sendWaitingNow,
    handOffSession,
    setHandoffSettings,
    saveLoop,
    stopLoop,
    answerPermission,
    answerQuestions,
    setReplyLevel,
    takeReturned,
    stopSession,
    renameSession,
    askForUpdate,
    answerOutput,
    loadImage: imageLoader.load,
  };
};
