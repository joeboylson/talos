// The hub between devices and viewers, by owner. It carries messages without
// reading them: each one goes to the program, which reads it and tells the
// relay what to send, keep or remember.
import type { ServerWebSocket, WebSocketHandler } from "bun";
import { allowInWindow, steadyNow, type BudgetWindow } from "./budget";
import { RELAY_CLOSES, RELAY_DEFAULTS, type CloseReason, type RelayCloses, type RelayLimits } from "./limits";

// Who a socket is, as the program checked it before opening it.
// checkedAtMs (on the relay's steady clock, see steadyNow): when the check
// began, so a sign-out or removal during the check still counts.
export type Who =
  | { kind: "device"; deviceId: string; owner: string; checkedAtMs: number }
  // expiresAtMs (wall clock): when its sign-in runs out.
  | { kind: "viewer"; owner: string; expiresAtMs: number; checkedAtMs: number };

export type RelaySocket<Data> = ServerWebSocket<Data>;
export type RawMessage = string | Buffer;

// What a device list is built from when it goes to an owner's viewers.
// liveReports: what each connected device said on the connection it has now.
// shownReports: what each device last said, kept while it's offline.
export type DeviceListView<Report> = {
  liveReports: ReadonlyMap<string, Report>;
  shownReports: ReadonlyMap<string, Report>;
  connectedDeviceIds: ReadonlySet<string>;
};

export type RelayOptions<Data, Device, Report, Entry> = {
  identify: (data: Data) => Who;
  // A device's report before it has said anything, kept as its live report
  // each time it connects.
  nothingReported: Report;
  readDevices: (owner: string) => Promise<Device[]>;
  deviceListMessage: (owner: string, devices: Device[], view: DeviceListView<Report>) => string;
  mergeFeed: (kept: Entry[], added: Entry[]) => Entry[];
  onDeviceMessage: (device: RelaySocket<Data>, raw: RawMessage) => void;
  onViewerMessage: (viewer: RelaySocket<Data>, raw: RawMessage) => void;
  onDeviceConnected?: (device: RelaySocket<Data>) => void;
  onDeviceDisconnected?: (device: RelaySocket<Data>) => void;
  // After the device list has gone to it (or failed to).
  onViewerOpened?: (viewer: RelaySocket<Data>) => void;
  onViewerClosed?: (viewer: RelaySocket<Data>) => void;
  // A socket's handler failed. It stays that socket's problem.
  onError: (socket: RelaySocket<Data>, error: unknown) => void;
  onDeviceListFailed: (owner: string, error: unknown) => void;
  // Sent to each device on every keep-alive tick, beside the socket's own
  // ping, for a device that listens for one of the program's.
  deviceKeepAliveText?: string;
  // Asked on every keep-alive tick which open viewers' sign-ins have ended,
  // for a sign-out this relay never saw (one on another server process, as
  // during a deploy). Those it names are closed as signed out.
  recheckViewers?: {
    findSignedOut: (viewers: RelaySocket<Data>[]) => Promise<RelaySocket<Data>[]>;
    onFailed: (error: unknown) => void;
  };
  // The same for devices: asked on every tick which connected devices were
  // removed where this relay can't see. Those it names are removed here too.
  recheckDevices?: {
    findRemoved: (devices: RelaySocket<Data>[]) => Promise<RelaySocket<Data>[]>;
    onFailed: (error: unknown) => void;
  };
  closes?: Partial<RelayCloses>;
  limits?: Partial<RelayLimits>;
};

export const createRelay = <Data, Device, Report extends object, Request, Entry>(options: RelayOptions<Data, Device, Report, Entry>) => {
  type Socket = RelaySocket<Data>;
  const { identify } = options;
  const limits: RelayLimits = { ...RELAY_DEFAULTS, ...options.limits };
  const closes: RelayCloses = { ...RELAY_CLOSES, ...options.closes };
  const closeWith = (socket: Socket, { code, reason }: CloseReason) => socket.close(code, reason);
  const ownerOf = (socket: Socket) => identify(socket.data).owner;

  const deviceSockets = new Map<string, Socket>();
  const viewerSockets = new Set<Socket>();
  const liveReports = new Map<string, Report>();
  const shownReports = new Map<string, Report>();
  // By device, so one device's report or removal only touches its own.
  const feedsByDevice = new Map<string, Map<string, Entry[]>>();
  const messageWindows = new Map<Socket, BudgetWindow>();
  const byteWindows = new Map<Socket, BudgetWindow>();

  const findOwned = (sockets: Iterable<Socket>, owner: string): Socket[] => [...sockets].filter((socket) => ownerOf(socket) === owner);

  // What goes to a viewer waits while its socket is backed up, and goes on
  // when it drains (Bun drops a message sent past its limit). A viewer that
  // stops reading for good would make it grow without end, so past a cap it's
  // closed.
  const waitingSends = new Map<Socket, { texts: string[]; bytes: number }>();
  const sendToViewer = (viewer: Socket, text: string): void => {
    // A viewer closed while it opened would keep a queue nothing ever drains.
    if (!viewerSockets.has(viewer)) return;
    const waiting = waitingSends.get(viewer);
    if (!waiting) {
      const sent = viewer.send(text);
      if (sent === 0) waitingSends.set(viewer, { texts: [text], bytes: Buffer.byteLength(text) });
      else if (sent === -1) waitingSends.set(viewer, { texts: [], bytes: 0 });
      return;
    }
    waiting.texts.push(text);
    waiting.bytes += Buffer.byteLength(text);
    if (waiting.bytes <= limits.maxWaitingViewerBytes) return;
    waitingSends.delete(viewer);
    closeWith(viewer, closes.tooFarBehind);
  };
  const sendWaiting = (viewer: Socket): void => {
    const waiting = waitingSends.get(viewer);
    if (!waiting) return;
    while (waiting.texts.length > 0) {
      const text = waiting.texts[0]!;
      const sent = viewer.send(text);
      if (sent === 0) return;
      waiting.texts.shift();
      waiting.bytes -= Buffer.byteLength(text);
      if (sent === -1) return;
    }
    waitingSends.delete(viewer);
  };
  const sendToViewers = (owner: string, text: string): void => findOwned(viewerSockets, owner).forEach((viewer) => sendToViewer(viewer, text));

  // False when the device isn't connected, or Bun dropped the message (0: its
  // socket is backed up past its limit). -1 means queued, so it still goes.
  const sendToDevice = (deviceId: string, text: string): boolean => {
    const device = deviceSockets.get(deviceId);
    if (!device) return false;
    return device.send(text) !== 0;
  };

  // Requests a viewer sent on to a device, under an id of the relay's own, so
  // a viewer can't name another's request. Each viewer forgets its oldest past
  // the cap, so one viewer's flood can't push out another's.
  const requestsByViewer = new Map<Socket, Map<string, Request>>();
  const rememberRequest = (viewer: Socket, request: Request): string => {
    const id = crypto.randomUUID();
    const pending = requestsByViewer.get(viewer) ?? new Map<string, Request>();
    requestsByViewer.set(viewer, pending);
    pending.set(id, request);
    const oldest = pending.keys().next().value;
    if (pending.size > limits.maxRequestsPerViewer && oldest) pending.delete(oldest);
    return id;
  };
  // Looked for only among the owner's open viewers, so a device can't reach
  // another owner's. One that isn't the answer is left for the real one.
  const takeRequest = (owner: string, id: string, isAnswer: (request: Request) => boolean): { viewer: Socket; request: Request } | null => {
    const viewer = findOwned(viewerSockets, owner).find((socket) => requestsByViewer.get(socket)?.has(id));
    const request = viewer && requestsByViewer.get(viewer)?.get(id);
    if (!viewer || request === undefined || !isAnswer(request)) return null;
    requestsByViewer.get(viewer)?.delete(id);
    return { viewer, request };
  };

  // Each owner's devices as of the last read. Every roster change ends in
  // refreshDeviceList, so this stays current and the frequent report changes
  // reuse it instead of reading again.
  const devicesByOwner = new Map<string, Device[]>();
  // Two reads for one owner can finish out of order; only the newest sends,
  // and an older read that worked is still sent when a newer one failed.
  const readCountByOwner = new Map<string, number>();
  const sentReadByOwner = new Map<string, number>();

  const sendDeviceListTo = (viewer: Socket, devices: Device[]) => {
    const view = { liveReports, shownReports, connectedDeviceIds: new Set(deviceSockets.keys()) };
    sendToViewer(viewer, options.deviceListMessage(ownerOf(viewer), devices, view));
  };
  const sendDeviceListToOwner = (owner: string, devices: Device[]) =>
    findOwned(viewerSockets, owner).forEach((viewer) => sendDeviceListTo(viewer, devices));

  const refreshDeviceList = async (owner: string): Promise<void> => {
    const readNumber = (readCountByOwner.get(owner) ?? 0) + 1;
    readCountByOwner.set(owner, readNumber);
    // A failed read drops the copy, so the next report reads fresh instead of
    // reusing a list that misses the change this read was for.
    const devices = await options.readDevices(owner).catch((error: unknown) => {
      devicesByOwner.delete(owner);
      throw error;
    });
    if (readNumber <= (sentReadByOwner.get(owner) ?? 0)) return;
    sentReadByOwner.set(owner, readNumber);
    if (readCountByOwner.get(owner) === readNumber) devicesByOwner.set(owner, devices);
    sendDeviceListToOwner(owner, devices);
  };

  // Reports come often; a burst becomes one send per window per owner, which
  // also caps what a flooding device can make the relay send.
  const listScheduledFor = new Set<string>();
  const scheduleDeviceList = (owner: string) => {
    if (listScheduledFor.has(owner)) return;
    listScheduledFor.add(owner);
    setTimeout(() => {
      listScheduledFor.delete(owner);
      const devices = devicesByOwner.get(owner);
      if (devices) return sendDeviceListToOwner(owner, devices);
      refreshDeviceList(owner).catch((error: unknown) => options.onDeviceListFailed(owner, error));
    }, limits.deviceListCoalesceMs);
  };

  const keepReport = (device: Socket, change: Partial<Report>): void => {
    const who = identify(device.data);
    if (who.kind !== "device") return;
    liveReports.set(who.deviceId, { ...(liveReports.get(who.deviceId) ?? options.nothingReported), ...change });
    shownReports.set(who.deviceId, { ...(shownReports.get(who.deviceId) ?? options.nothingReported), ...change });
    scheduleDeviceList(who.owner);
  };

  const keepFeed = (deviceId: string, feedName: string, entries: Entry[]): void => {
    const feeds = feedsByDevice.get(deviceId) ?? new Map<string, Entry[]>();
    feedsByDevice.set(deviceId, feeds);
    feeds.set(feedName, options.mergeFeed(feeds.get(feedName) ?? [], entries));
  };
  const endFeed = (deviceId: string, feedName: string): void => void feedsByDevice.get(deviceId)?.delete(feedName);
  const feedNames = (deviceId: string): string[] => [...(feedsByDevice.get(deviceId)?.keys() ?? [])];
  const feed = (deviceId: string, feedName: string): Entry[] => feedsByDevice.get(deviceId)?.get(feedName) ?? [];

  const deviceData = (deviceId: string): Data | undefined => deviceSockets.get(deviceId)?.data;
  const updateDevice = (deviceId: string, change: (data: Data) => Data): void => {
    const device = deviceSockets.get(deviceId);
    if (device) device.data = change(device.data);
  };
  const connectedDeviceIds = (owner: string): string[] =>
    findOwned(deviceSockets.values(), owner).flatMap((socket) => {
      const who = identify(socket.data);
      return who.kind === "device" ? [who.deviceId] : [];
    });

  // When each socket was last heard from (a message, or the answer to a
  // ping), so one that's gone silent (a sleeping laptop) is closed instead of
  // looking connected for good.
  const lastHeardAtMs = new Map<Socket, number>();
  const heardFrom = (socket: Socket) => lastHeardAtMs.set(socket, steadyNow());

  // A viewer is checked only as it opens, so this is where an expired sign-in
  // is cut.
  const pingAll = (heardNowMs = steadyNow()): void => {
    const nowMs = Date.now();
    const expiredViewers = [...viewerSockets].filter((socket) => {
      const who = identify(socket.data);
      return who.kind === "viewer" && who.expiresAtMs <= nowMs;
    });
    expiredViewers.forEach((socket) => closeWith(socket, closes.expired));
    const isExpired = new Set(expiredViewers);
    [...deviceSockets.values(), ...viewerSockets].forEach((socket) => {
      if (isExpired.has(socket)) return;
      if (heardNowMs - (lastHeardAtMs.get(socket) ?? heardNowMs) > limits.silentAfterMs) return closeWith(socket, closes.silent);
      socket.ping();
      if (options.deviceKeepAliveText !== undefined && identify(socket.data).kind === "device") socket.send(options.deviceKeepAliveText);
    });
    const { recheckViewers, recheckDevices } = options;
    const viewersLeft = [...viewerSockets].filter((socket) => !isExpired.has(socket));
    if (recheckViewers && viewersLeft.length > 0) {
      recheckViewers
        .findSignedOut(viewersLeft)
        .then((signedOut) => signedOut.forEach((viewer) => closeWith(viewer, closes.signedOut)))
        .catch(recheckViewers.onFailed);
    }
    const devices = [...deviceSockets.values()];
    if (recheckDevices && devices.length > 0) {
      recheckDevices
        .findRemoved(devices)
        .then((removed) => removed.forEach(removeIfStillConnected))
        .catch(recheckDevices.onFailed);
    }
  };

  // Only the connection that was checked: a newer one is checked on the next tick.
  const removeIfStillConnected = (socket: Socket): void => {
    const who = identify(socket.data);
    if (who.kind === "device" && deviceSockets.get(who.deviceId) === socket) removeDevice(who.deviceId);
  };

  // When each sign-out or removal happened, for checks already under way then.
  // Older ones go as new ones come, so neither map grows for good.
  const noteRecent = (recent: Map<string, number>, key: string): void => {
    const nowMs = steadyNow();
    [...recent].filter(([, atMs]) => nowMs - atMs > limits.recentForMs).forEach(([oldKey]) => recent.delete(oldKey));
    recent.set(key, nowMs);
  };

  const signedOutAtMsByOwner = new Map<string, number>();
  const signOut = (owner: string): void => {
    noteRecent(signedOutAtMsByOwner, owner);
    findOwned(viewerSockets, owner).forEach((viewer) => closeWith(viewer, closes.signedOut));
  };

  const removedAtMsByDevice = new Map<string, number>();
  const removeDevice = (deviceId: string): void => {
    noteRecent(removedAtMsByDevice, deviceId);
    const device = deviceSockets.get(deviceId);
    if (device) closeWith(device, closes.removed);
    shownReports.delete(deviceId);
    feedsByDevice.delete(deviceId);
  };

  const openSocket = async (socket: Socket): Promise<void> => {
    const who = identify(socket.data);
    if (who.kind === "viewer") {
      if (who.checkedAtMs <= (signedOutAtMsByOwner.get(who.owner) ?? -Infinity)) return closeWith(socket, closes.signedOut);
      viewerSockets.add(socket);
      // From the kept copy, or a numbered read (which sends to this viewer
      // too), so an older read can't land after a newer one. The viewer is
      // told it's open even if the read fails: a later report brings the list,
      // but nothing would bring what the program sends it on opening.
      try {
        const devices = devicesByOwner.get(who.owner);
        if (devices) sendDeviceListTo(socket, devices);
        else await refreshDeviceList(who.owner);
      } finally {
        options.onViewerOpened?.(socket);
      }
      return;
    }
    if (who.checkedAtMs <= (removedAtMsByDevice.get(who.deviceId) ?? -Infinity)) return closeWith(socket, closes.removed);
    const older = deviceSockets.get(who.deviceId);
    if (older) closeWith(older, closes.replaced);
    deviceSockets.set(who.deviceId, socket);
    liveReports.set(who.deviceId, options.nothingReported);
    options.onDeviceConnected?.(socket);
    await refreshDeviceList(who.owner);
  };

  const closeSocket = async (socket: Socket): Promise<void> => {
    const who = identify(socket.data);
    if (who.kind === "viewer") {
      viewerSockets.delete(socket);
      options.onViewerClosed?.(socket);
      return;
    }
    // A replaced connection closing late mustn't remove its replacement.
    if (deviceSockets.get(who.deviceId) !== socket) return;
    deviceSockets.delete(who.deviceId);
    liveReports.delete(who.deviceId);
    options.onDeviceDisconnected?.(socket);
    await refreshDeviceList(who.owner);
  };

  const websocketHandlers: WebSocketHandler<Data> = {
    open(socket) {
      heardFrom(socket);
      openSocket(socket).catch((error: unknown) => options.onError(socket, error));
    },

    pong(socket) {
      heardFrom(socket);
    },

    message(socket, raw) {
      heardFrom(socket);
      // Bytes, not characters, are what the program will parse.
      const nowMs = steadyNow();
      const messageCheck = allowInWindow(messageWindows.get(socket), nowMs, 1, { windowMs: limits.budgetWindowMs, max: limits.maxMessagesPerWindow });
      messageWindows.set(socket, messageCheck.window);
      if (!messageCheck.isAllowed) return;
      const messageBytes = typeof raw === "string" ? Buffer.byteLength(raw) : raw.length;
      const byteCheck = allowInWindow(byteWindows.get(socket), nowMs, messageBytes, { windowMs: limits.budgetWindowMs, max: limits.maxBytesPerWindow });
      byteWindows.set(socket, byteCheck.window);
      if (!byteCheck.isAllowed) return;
      try {
        if (identify(socket.data).kind === "viewer") return options.onViewerMessage(socket, raw);
        options.onDeviceMessage(socket, raw);
      } catch (error) {
        options.onError(socket, error);
      }
    },

    drain(socket) {
      sendWaiting(socket);
    },

    close(socket) {
      lastHeardAtMs.delete(socket);
      waitingSends.delete(socket);
      requestsByViewer.delete(socket);
      byteWindows.delete(socket);
      messageWindows.delete(socket);
      closeSocket(socket).catch((error: unknown) => options.onError(socket, error));
    },
  };

  return {
    websocketHandlers,
    pingAll,
    sendToDevice,
    sendToViewer,
    sendToViewers,
    deviceData,
    updateDevice,
    connectedDeviceIds,
    keepReport,
    liveReport: (deviceId: string): Report | undefined => liveReports.get(deviceId),
    shownReport: (deviceId: string): Report | undefined => shownReports.get(deviceId),
    keepFeed,
    endFeed,
    feedNames,
    feed,
    rememberRequest,
    takeRequest,
    refreshDeviceList,
    deviceList: (owner: string): Device[] | undefined => devicesByOwner.get(owner),
    signOut,
    removeDevice,
  };
};

export type Relay<Data, Device, Report extends object, Request, Entry> = ReturnType<typeof createRelay<Data, Device, Report, Request, Entry>>;
