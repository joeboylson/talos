import { afterEach, describe, expect, test } from "bun:test";
import type { ServerWebSocket } from "bun";
import { connectToHub, type HubLink, type LinkChange, type Message } from "../index";

// A hub inside the test: it records what each connection sends and the key it
// came with, and does what a test tells it on each connect.
type HubSocket = ServerWebSocket<{ key: string }>;
const startHub = (onOpen: (socket: HubSocket, connectionNumber: number) => void = () => {}) => {
  const received: { connection: number; message: Message }[] = [];
  const keys: string[] = [];
  const sockets: HubSocket[] = [];
  const server = Bun.serve<{ key: string }>({
    port: 0,
    fetch(request, upgrader) {
      const key = (request.headers.get("authorization") ?? "").replace(/^Bearer /, "");
      if (upgrader.upgrade(request, { data: { key } })) return;
      return new Response("?", { status: 400 });
    },
    websocket: {
      open(socket) {
        keys.push(socket.data.key);
        sockets.push(socket);
        onOpen(socket, sockets.length);
      },
      message(socket, raw) {
        received.push({ connection: sockets.indexOf(socket) + 1, message: JSON.parse(String(raw)) });
      },
    },
  });
  return { url: `ws://127.0.0.1:${server.port}`, received, keys, sockets, stop: () => server.stop(true) };
};

const cleanups: (() => void)[] = [];
afterEach(() => cleanups.splice(0).forEach((cleanup) => cleanup()));

const FAST = { firstRetryMs: 20, longestRetryMs: 80, stableAfterMs: 10_000, closeWaitMs: 20, resendBytesPerMs: 1_000_000 };

const linkTo = (url: string, extra: Partial<Parameters<typeof connectToHub>[0]> = {}) => {
  const changes: LinkChange[] = [];
  const messages: unknown[] = [];
  const link: HubLink = connectToHub({
    hubUrl: url,
    getKey: async () => "key-1",
    onMessage: (message) => messages.push(message),
    onChange: (change) => changes.push(change),
    ...extra,
    limits: { ...FAST, ...extra.limits },
  });
  cleanups.push(() => link.stop());
  return { link, changes, messages };
};

const until = async (isDone: () => boolean, timeoutMs = 3000): Promise<void> => {
  const giveUpAt = Date.now() + timeoutMs;
  while (!isDone()) {
    if (Date.now() > giveUpAt) throw new Error("timed out waiting");
    await Bun.sleep(5);
  }
};

const toEntries = (items: Message[]): Message => ({ type: "entries", items });

describe("connecting", () => {
  test("sends the key as a bearer token, then the latest messages, then each feed in batches, in the order they were kept", async () => {
    const hub = startHub();
    cleanups.push(hub.stop);
    const { link } = linkTo(hub.url, { limits: { maxBatchItems: 2 } });
    link.keepFeed("web", [{ n: 1 }, { n: 2 }, { n: 3 }], toEntries);
    link.keepLatest("sessions", { type: "sessions", names: ["web"] });
    link.keepLatest("folders", { type: "folders", names: ["talos"] });
    await until(() => hub.received.length === 4);
    expect(hub.keys).toEqual(["key-1"]);
    expect(hub.received.map(({ message }) => message)).toEqual([
      { type: "sessions", names: ["web"] },
      { type: "folders", names: ["talos"] },
      { type: "entries", items: [{ n: 1 }, { n: 2 }] },
      { type: "entries", items: [{ n: 3 }] },
    ]);
  });

  test("answers the hub's ping with a pong of the same id, and doesn't pass it on", async () => {
    const hub = startHub((socket) => {
      socket.send(JSON.stringify({ type: "ping", id: "keep-alive" }));
      socket.send(JSON.stringify({ type: "hello" }));
    });
    cleanups.push(hub.stop);
    const { messages } = linkTo(hub.url);
    await until(() => hub.received.length === 1 && messages.length === 1);
    expect(hub.received[0]!.message).toEqual({ type: "pong", id: "keep-alive" });
    expect(messages).toEqual([{ type: "hello" }]);
  });

  test("a message that isn't JSON reaches the program as null", async () => {
    const hub = startHub((socket) => socket.send("not json"));
    cleanups.push(hub.stop);
    const { messages } = linkTo(hub.url);
    await until(() => messages.length === 1);
    expect(messages).toEqual([null]);
  });
});

describe("staying connected", () => {
  test("each close is reported once, with its code, and retried with waits that double up to the longest", async () => {
    const hub = startHub((socket) => socket.close(4000, "replaced"));
    cleanups.push(hub.stop);
    const { changes } = linkTo(hub.url);
    await until(() => changes.filter((change) => !change.isConnected).length >= 4);
    const closes = changes.filter((change): change is Extract<LinkChange, { closeCode: number | null }> => "closeCode" in change);
    expect(closes.slice(0, 4).map(({ closeCode, retryInMs }) => [closeCode, retryInMs])).toEqual([
      [4000, 20],
      [4000, 40],
      [4000, 80],
      [4000, 80],
    ]);
    expect(changes.filter((change) => change.isConnected).length).toBe(closes.length);
  });

  test("a connection that stayed up starts the waits over", async () => {
    const hub = startHub((socket, connectionNumber) => {
      if (connectionNumber <= 2) socket.close(1000, "bye");
      else setTimeout(() => socket.close(1000, "bye"), 150);
    });
    cleanups.push(hub.stop);
    const { changes } = linkTo(hub.url, { limits: { stableAfterMs: 100 } });
    await until(() => changes.filter((change) => "closeCode" in change).length === 3);
    expect(changes.filter((change) => "closeCode" in change).map((change) => ("retryInMs" in change ? change.retryInMs : 0))).toEqual([20, 40, 20]);
  });

  test("a silent hub is given up on and dialled again", async () => {
    const hub = startHub();
    cleanups.push(hub.stop);
    const { changes } = linkTo(hub.url, { limits: { silentAfterMs: 100 } });
    await until(() => hub.sockets.length >= 2);
    expect(changes).toContainEqual(expect.objectContaining({ isConnected: false, closeCode: null, reason: "heard nothing from the hub" }));
  });

  test("once it gives up on a silent hub, it isn't connected and sends nothing", async () => {
    const hub = startHub();
    cleanups.push(hub.stop);
    // Sees the link at the moment it closes the socket, before the close is done.
    const seenAtClose: { isConnected: boolean; isSent: boolean }[] = [];
    const RealWebSocket = globalThis.WebSocket;
    let link: HubLink | undefined;
    globalThis.WebSocket = class extends RealWebSocket {
      close(code?: number, reason?: string) {
        if (link) seenAtClose.push({ isConnected: link.isConnected(), isSent: link.send({ type: "hello" }) });
        super.close(code, reason);
      }
    };
    cleanups.push(() => void (globalThis.WebSocket = RealWebSocket));
    link = linkTo(hub.url, { limits: { silentAfterMs: 100 } }).link;
    await until(() => seenAtClose.length >= 1);
    expect(seenAtClose[0]).toEqual({ isConnected: false, isSent: false });
  });

  test("a connection that never opens is given up on", async () => {
    // Takes the connection but never answers it.
    const mute = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data: () => {} } });
    cleanups.push(() => mute.stop(true));
    const { changes } = linkTo(`ws://127.0.0.1:${mute.port}`, { limits: { silentAfterMs: 100 } });
    await until(() => changes.length >= 1);
    expect(changes[0]).toEqual(expect.objectContaining({ isConnected: false }));
  });

  test("a key that can't be had is reported with its wait, and tried again", async () => {
    const hub = startHub();
    cleanups.push(hub.stop);
    let calls = 0;
    const { changes } = linkTo(hub.url, {
      getKey: async () => {
        calls += 1;
        if (calls < 3) throw new Error("pairing busy");
        return "key-3";
      },
    });
    await until(() => hub.keys.length === 1);
    expect(hub.keys).toEqual(["key-3"]);
    expect(changes.slice(0, 2)).toEqual([
      expect.objectContaining({ isConnected: false, failedAttempts: 1, retryInMs: 20 }),
      expect.objectContaining({ isConnected: false, failedAttempts: 2, retryInMs: 40 }),
    ]);
  });

  test("a streak of failures to get a key doesn't lengthen the wait after a connection closes", async () => {
    const hub = startHub((socket) => socket.close(1000, "bye"));
    cleanups.push(hub.stop);
    let calls = 0;
    const { changes } = linkTo(hub.url, {
      getKey: async () => {
        calls += 1;
        if (calls <= 3) throw new Error("not yet");
        return "key";
      },
    });
    await until(() => changes.some((change) => "closeCode" in change));
    expect(changes.find((change) => "closeCode" in change)).toEqual(expect.objectContaining({ closeCode: 1000, retryInMs: 20 }));
  });

  test("stop closes it and it never dials again", async () => {
    const hub = startHub();
    cleanups.push(hub.stop);
    const { link } = linkTo(hub.url);
    await until(() => hub.sockets.length === 1);
    link.stop();
    await Bun.sleep(150);
    expect(hub.sockets.length).toBe(1);
    expect(link.isConnected()).toBe(false);
  });
});

describe("keeping the hub up to date", () => {
  test("a feed's live sends wait while its resend runs, so nothing newer arrives before something older", async () => {
    const hub = startHub();
    cleanups.push(hub.stop);
    // Slow enough that the resend is still going when the live send comes.
    const { link } = linkTo(hub.url, { limits: { maxBatchItems: 1, resendBytesPerMs: 0.5 } });
    const items = [{ n: 1 }, { n: 2 }, { n: 3 }];
    link.keepFeed("log", items, toEntries);
    await until(() => hub.received.length === 1);
    const withFourth = [...items, { n: 4 }];
    link.keepFeed("log", withFourth, toEntries);
    link.sendLive("log", [{ n: 4 }]);
    await until(() => hub.received.length === 4);
    expect(hub.received.map(({ message }) => message)).toEqual([1, 2, 3, 4].map((n) => toEntries([{ n }])));
  });

  test("a resend cut off by a drop doesn't touch the next connection's", async () => {
    const hub = startHub();
    cleanups.push(hub.stop);
    const { link } = linkTo(hub.url, { limits: { maxBatchItems: 1, resendBytesPerMs: 0.5 } });
    // Unchanged items keep their objects, as a program's merge leaves them.
    const items = [{ n: 1 }, { n: 2 }, { n: 3 }];
    link.keepFeed("log", items, toEntries);
    await until(() => hub.received.length === 1);
    hub.sockets[0]!.close(1000, "drop");
    await until(() => hub.sockets.length === 2);
    // While the second connection's resend runs, a live item waits for it.
    link.keepFeed("log", [...items, { n: 4 }], toEntries);
    link.sendLive("log", [{ n: 4 }]);
    await until(() => hub.received.filter(({ connection }) => connection === 2).length === 4);
    const second = hub.received.filter(({ connection }) => connection === 2).map(({ message }) => message);
    expect(second).toEqual([1, 2, 3, 4].map((n) => toEntries([{ n }])));
  });

  test("a live send goes at once when the feed isn't being resent, and a dropped feed isn't resent", async () => {
    const hub = startHub();
    cleanups.push(hub.stop);
    const { link } = linkTo(hub.url);
    await until(() => link.isConnected());
    link.keepFeed("log", [{ n: 1 }], toEntries);
    link.sendLive("log", [{ n: 1 }]);
    await until(() => hub.received.length === 1);
    link.dropFeed("log");
    link.sendLive("log", [{ n: 2 }]);
    hub.sockets[0]!.close(1000, "drop");
    await until(() => hub.sockets.length === 2);
    await Bun.sleep(50);
    expect(hub.received.map(({ message }) => message)).toEqual([toEntries([{ n: 1 }])]);
  });
});
