// One device's line to a hub: connect, stay connected, and make sure the hub
// always has what the device keeps, sent again after every reconnect. Messages
// are plain JSON objects the link never reads, except its own keep-alive.
import { batchBySize } from "./batches";
import { LINK_DEFAULTS, type LinkLimits } from "./limits";
import { retryWaitFor } from "./retry";

export type Message = Record<string, unknown>;

// What the program hears about the connection. A connection is reported closed
// once, and never after a newer one has started.
// closeCode is null when the link gave up on a silent hub itself.
export type LinkChange =
  | { isConnected: true }
  | { isConnected: false; closeCode: number | null; reason: string; retryInMs: number }
  | { isConnected: false; error: unknown; retryInMs: number; failedAttempts: number };

export type LinkOptions = {
  hubUrl: string | URL;
  // Called before every connect. Throwing counts as a failed attempt.
  getKey: () => Promise<string>;
  // The key as request headers; a bearer token unless the program says otherwise.
  headersFor?: (key: string) => Record<string, string>;
  // Every message from the hub but its keep-alive pings, parsed (null when it
  // isn't JSON), for the program to read.
  onMessage: (message: unknown) => void;
  onChange?: (change: LinkChange) => void;
  // How long to wait after a failed attempt; doubling waits unless the program
  // knows better (talos waits longer when pairing is busy).
  retryWaitMs?: (failedAttempts: number, error: unknown) => number;
  limits?: Partial<LinkLimits>;
};

// The keep-alive is the link's own message: the hub sends a ping with an id,
// the link answers a pong with the same id. Any message counts as hearing
// from the hub.
const isPing = (value: unknown): value is { type: "ping"; id: string } =>
  typeof value === "object" && value !== null && Reflect.get(value, "type") === "ping" && typeof Reflect.get(value, "id") === "string";

const parseOrNull = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

type Feed = { items: readonly Message[]; toMessage: (items: Message[]) => Message };

// One attempt's socket and what belongs to it: a resend started on one
// connection stops when it's gone and never touches the next one's.
// gaveUpOnSilence: the link closed it for hearing nothing, so its close is
// reported as that, whatever code the socket's own close brings.
type Connection = { socket: WebSocket | null; openedAtMs: number | null; isOpen: boolean; isClosed: boolean; gaveUpOnSilence: boolean; heldFeeds: Set<string> };

export const connectToHub = (options: LinkOptions) => {
  const limits = { ...LINK_DEFAULTS, ...options.limits };
  const headersFor = options.headersFor ?? ((key: string) => ({ Authorization: `Bearer ${key}` }));
  const retryWaitMs = options.retryWaitMs ?? ((failedAttempts: number) => retryWaitFor(failedAttempts, limits.firstRetryMs, limits.longestRetryMs));
  const tell = (change: LinkChange) => options.onChange?.(change);

  // What the hub must always have: the latest of each named message (in the
  // order first kept), then each feed's items (in the order first kept).
  const latest = new Map<string, Message>();
  const feeds = new Map<string, Feed>();

  let current: Connection | null = null;
  // Counted apart: failures to get a key (cleared once one comes) and
  // connections that closed (cleared only by one that stayed up), so a
  // streak of one doesn't lengthen the wait after the other.
  let keyFailures = 0;
  let failedAttempts = 0;
  let isStopped = false;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;

  const sendOn = (connection: Connection | null, message: Message): boolean => {
    if (!connection?.isOpen || connection !== current || !connection.socket) return false;
    connection.socket.send(JSON.stringify(message));
    return true;
  };

  const scheduleRetry = (waitMs: number) => {
    if (isStopped) return;
    retryTimer = setTimeout(() => void attempt(), waitMs);
  };

  // Sends one feed's items again, in paced batches. Items kept or changed
  // during a pause go out in the next round (an unchanged item keeps its
  // object, so it isn't sent twice). False if the connection changed.
  const resendFeed = async (connection: Connection, name: string): Promise<boolean> => {
    const sentItems = new Set<Message>();
    while (true) {
      const feed = feeds.get(name);
      const unsentItems = (feed?.items ?? []).filter((item) => !sentItems.has(item));
      if (!feed || unsentItems.length === 0) return true;
      for (const batch of batchBySize(unsentItems, limits.maxBatchBytes, limits.maxBatchItems)) {
        if (!sendOn(connection, feed.toMessage(batch.items))) return false;
        batch.items.forEach((item) => sentItems.add(item));
        await Bun.sleep(batch.byteCount / limits.resendBytesPerMs);
      }
    }
  };

  // Everything kept, again: the latest messages first (a hub may need them to
  // make sense of a feed), then each feed, holding back its live sends until
  // its own resend is done, so nothing newer arrives before something older.
  const resendKept = async (connection: Connection) => {
    latest.forEach((message) => sendOn(connection, message));
    connection.heldFeeds = new Set(feeds.keys());
    for (const name of [...connection.heldFeeds]) {
      const isStillThisConnection = await resendFeed(connection, name);
      if (!isStillThisConnection) return;
      connection.heldFeeds.delete(name);
    }
  };

  const attempt = async (): Promise<void> => {
    if (isStopped) return;
    const connection: Connection = { socket: null, openedAtMs: null, isOpen: false, isClosed: false, gaveUpOnSilence: false, heldFeeds: new Set() };
    current = connection;
    const key = await options.getKey().catch((error: unknown) => {
      keyFailures += 1;
      const waitMs = retryWaitMs(keyFailures, error);
      tell({ isConnected: false, error, retryInMs: waitMs, failedAttempts: keyFailures });
      scheduleRetry(waitMs);
      return null;
    });
    if (key === null || isStopped || current !== connection) return;
    keyFailures = 0;
    const socket = new WebSocket(options.hubUrl, { headers: headersFor(key) } as Bun.WebSocketOptions);
    connection.socket = socket;

    // Timed from the start too: a connection can hang before it opens.
    let silenceTimer: ReturnType<typeof setTimeout> | undefined;
    const closed = (socketCloseCode: number, socketReason: string) => {
      if (connection.isClosed) return;
      const closeCode = connection.gaveUpOnSilence ? null : socketCloseCode;
      const reason = connection.gaveUpOnSilence ? "heard nothing from the hub" : socketReason;
      connection.isClosed = true;
      connection.isOpen = false;
      clearTimeout(silenceTimer);
      // A connection that stayed up long enough starts the waits over.
      const wasStable = connection.openedAtMs !== null && Date.now() - connection.openedAtMs >= limits.stableAfterMs;
      failedAttempts = wasStable ? 1 : failedAttempts + 1;
      if (current !== connection) return;
      const waitMs = retryWaitMs(failedAttempts, null);
      tell({ isConnected: false, closeCode, reason, retryInMs: waitMs });
      scheduleRetry(waitMs);
    };
    const heardFromHub = () => {
      clearTimeout(silenceTimer);
      silenceTimer = setTimeout(() => {
        connection.gaveUpOnSilence = true;
        // Not open from here: the close can take up to closeWaitMs, and a
        // closing socket drops what's sent on it.
        connection.isOpen = false;
        socket.close();
        // A close on a dead network may never finish, so it's taken as done.
        setTimeout(() => closed(0, ""), limits.closeWaitMs);
      }, limits.silentAfterMs);
    };
    heardFromHub();

    socket.onopen = () => {
      if (current !== connection) return void socket.close();
      connection.isOpen = true;
      connection.openedAtMs = Date.now();
      heardFromHub();
      tell({ isConnected: true });
      void resendKept(connection);
    };
    socket.onmessage = (event) => {
      heardFromHub();
      const value = parseOrNull(String(event.data));
      if (isPing(value)) return void sendOn(connection, { type: "pong", id: value.id });
      options.onMessage(value);
    };
    socket.onclose = (event) => closed(event.code, event.reason);
  };

  // A feed's new or changed items, sent now, unless its resend on this
  // connection hasn't finished: then they go with it.
  const sendLive = (name: string, items: readonly Message[]): void => {
    const feed = feeds.get(name);
    if (!feed || !current?.isOpen || current.heldFeeds.has(name)) return;
    batchBySize(items, limits.maxBatchBytes, limits.maxBatchItems).forEach((batch) => sendOn(current, feed.toMessage(batch.items)));
  };

  void attempt();

  return {
    // A message now, if connected. False when it couldn't go.
    send: (message: Message): boolean => sendOn(current, message),
    // The newest of a named message: sent now, and again after every reconnect.
    keepLatest: (name: string, message: Message): void => {
      latest.set(name, message);
      sendOn(current, message);
    },
    // A feed's whole latest list of items, and how a batch of them becomes a
    // message. Sends nothing by itself: sendLive sends what's new.
    keepFeed: <Item extends Message>(name: string, items: readonly Item[], toMessage: (items: Item[]) => Message): void =>
      // Stored as plain messages; only this feed's own toMessage ever sees its items.
      void feeds.set(name, { items, toMessage: toMessage as (items: Message[]) => Message }),
    sendLive,
    dropFeed: (name: string): void => {
      feeds.delete(name);
      current?.heldFeeds.delete(name);
    },
    isConnected: (): boolean => current?.isOpen === true,
    // Closes the connection and stops retrying, for good.
    stop: (): void => {
      isStopped = true;
      clearTimeout(retryTimer);
      current?.socket?.close();
    },
  };
};

export type HubLink = ReturnType<typeof connectToHub>;
