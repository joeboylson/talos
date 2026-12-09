// Helpers the examples share: a hub on this machine that serves a relay, and
// a client to connect to it. The hub's "check" is the address itself
// (?device=<id>&owner=<owner> or ?viewer=<name>&owner=<owner>), standing in
// for the key or sign-in a real program would check before opening a socket.
import type { WebSocketHandler } from "bun";
import { steadyNow, type Who } from "../../index";

export type Peer = { who: Who; name: string };
const SIGN_IN_LASTS_MS = 60 * 60 * 1000;

export const identifyPeer = (peer: Peer): Who => peer.who;

const peerFrom = (url: URL, expiresInMs: number): Peer | null => {
  const owner = url.searchParams.get("owner");
  const deviceId = url.searchParams.get("device");
  const viewerName = url.searchParams.get("viewer");
  const checkedAtMs = steadyNow();
  if (!owner) return null;
  if (deviceId) return { who: { kind: "device", deviceId, owner, checkedAtMs }, name: deviceId };
  // A sign-in that runs out sooner, for an example that shows it running out.
  const signInLastsMs = Number(url.searchParams.get("expiresInMs") ?? expiresInMs);
  if (viewerName) return { who: { kind: "viewer", owner, expiresAtMs: Date.now() + signInLastsMs, checkedAtMs }, name: viewerName };
  return null;
};

export const serveHub = (websocket: WebSocketHandler<Peer>, { expiresInMs = SIGN_IN_LASTS_MS } = {}) => {
  const server = Bun.serve<Peer>({
    port: 0,
    hostname: "127.0.0.1",
    fetch: (request, upgrader) => {
      const peer = peerFrom(new URL(request.url), expiresInMs);
      if (!peer) return new Response("say who you are", { status: 401 });
      return upgrader.upgrade(request, { data: peer }) ? undefined : new Response("a hub for the examples", { status: 426 });
    },
    websocket,
  });
  return { url: `ws://127.0.0.1:${server.port}`, stop: () => server.stop(true) };
};

export type Client = {
  received: Record<string, unknown>[];
  send: (message: unknown) => void;
  close: () => void;
  // The close code, once the hub has closed it.
  closedWith: () => number | null;
};

export const connectClient = async (
  hubUrl: string,
  query: Record<string, string>,
  onMessage: (message: Record<string, unknown>, send: (message: unknown) => void) => void = () => {},
): Promise<Client> => {
  const socket = new WebSocket(`${hubUrl}/?${new URLSearchParams(query)}`);
  const received: Record<string, unknown>[] = [];
  let closeCode: number | null = null;
  const send = (message: unknown) => socket.send(JSON.stringify(message));
  socket.onmessage = (event) => {
    const message = JSON.parse(String(event.data)) as Record<string, unknown>;
    received.push(message);
    onMessage(message, send);
  };
  socket.onclose = (event) => void (closeCode = event.code);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });
  return { received, send, close: () => socket.close(), closedWith: () => closeCode };
};

export const until = async (isDone: () => boolean, timeoutMs = 3000): Promise<boolean> => {
  const giveUpAt = Date.now() + timeoutMs;
  while (!isDone()) {
    if (Date.now() > giveUpAt) return false;
    await Bun.sleep(5);
  }
  return true;
};

export const parseOrNull = (raw: string | Buffer): Record<string, unknown> | null => {
  try {
    const value: unknown = JSON.parse(String(raw));
    return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};
