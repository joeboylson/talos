// A small hub for the examples, standing in for a real server: it takes any
// key, pings each device to keep it alive, and hands every other message to
// the example. It can restart (forgetting every connection), drop every
// connection, or go silent, so an example can show the link getting through.
import type { Server, ServerWebSocket } from "bun";

export type HubMessage = Record<string, unknown>;
export type HubOptions = { pingEveryMs: number; onMessage: (message: HubMessage) => void };

export const startHub = ({ pingEveryMs, onMessage }: HubOptions) => {
  const sockets = new Set<ServerWebSocket<undefined>>();
  let silentUntilMs = 0;
  const isSilent = () => Date.now() < silentUntilMs;

  const serve = (port: number): Server<undefined> =>
    Bun.serve({
      port,
      hostname: "127.0.0.1",
      fetch: (request, server) => (server.upgrade(request) ? undefined : new Response("a hub for the examples", { status: 426 })),
      websocket: {
        open: (socket) => void sockets.add(socket),
        close: (socket) => void sockets.delete(socket),
        message: (_socket, raw) => {
          if (isSilent()) return;
          const message = JSON.parse(String(raw)) as HubMessage;
          if (message.type !== "pong") onMessage(message);
        },
      },
    });

  let server = serve(0);
  const port = server.port;
  if (port === undefined) throw new Error("the example hub didn't get a port");
  const pinger = setInterval(() => {
    if (!isSilent()) sockets.forEach((socket) => socket.send(JSON.stringify({ type: "ping", id: "keep-alive" })));
  }, pingEveryMs);

  return {
    url: `ws://127.0.0.1:${port}`,
    // Down for a while, then back on the same address, knowing nothing.
    restart: async (downForMs: number): Promise<void> => {
      server.stop(true);
      sockets.clear();
      await Bun.sleep(downForMs);
      server = serve(port);
    },
    dropEveryone: (): void => sockets.forEach((socket) => socket.close(1001, "the hub dropped everyone")),
    // Takes nothing and sends nothing for a while, like a frozen server.
    goSilent: (forMs: number): void => void (silentUntilMs = Date.now() + forMs),
    stop: (): void => {
      clearInterval(pinger);
      server.stop(true);
    },
  };
};

export type ExampleHub = ReturnType<typeof startHub>;

export const until = async (isDone: () => boolean, timeoutMs: number): Promise<boolean> => {
  const giveUpAt = Date.now() + timeoutMs;
  while (!isDone()) {
    if (Date.now() > giveUpAt) return false;
    await Bun.sleep(10);
  }
  return true;
};
