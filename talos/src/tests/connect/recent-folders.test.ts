import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { MachineToServer } from "talos-shared";

// Real talos (runConnect, in its own process) between a stand-in session
// runner, which takes every start but "refused", and a stand-in server.
const home = realpathSync(mkdtempSync(join(tmpdir(), "talos-connect-recent-")));
const code = realpathSync(mkdtempSync(join(tmpdir(), "talos-code-")));
const runner = Bun.serve({
  unix: join(home, "runner.sock"),
  async fetch(request) {
    const path = new URL(request.url).pathname;
    if (path === "/health") return new Response("ok");
    if (path === "/sessions" && request.method === "POST") {
      const isRefused = (await request.text()).includes('"refused"');
      return isRefused ? Response.json({ code: "too-many-sessions", reason: "too many sessions" }, { status: 429 }) : Response.json({ ok: true });
    }
    if (path === "/sessions") return Response.json([]);
    if (path !== "/events") return new Response("?", { status: 404 });
    // No sessions, as once they've all ended.
    const line = JSON.stringify({ type: "sessions", sessions: [] });
    return new Response(new ReadableStream({ start: (controller) => controller.enqueue(new TextEncoder().encode(`${line}\n`)) }));
  },
});
const fromTalos: MachineToServer[] = [];
let machineSocket: { send: (text: string) => void } | null = null;
const server = Bun.serve({
  port: 0,
  fetch(request, upgrader) {
    const path = new URL(request.url).pathname;
    if (path === "/api/machine/check") return Response.json({ machineName: "m" });
    if (path === "/api/sockets/machine" && upgrader.upgrade(request)) return;
    return new Response("?", { status: 404 });
  },
  websocket: {
    open: (socket) => void (machineSocket = socket),
    message: (_socket, raw) => void fromTalos.push(JSON.parse(String(raw))),
  },
});
let stopTalos = () => {};
afterAll(() => {
  stopTalos();
  runner.stop(true);
  server.stop(true);
  [home, code].forEach((folder) => rmSync(folder, { recursive: true, force: true }));
});

const WAIT_MS = 8000;
const waitFor = async (what: string, isReady: () => boolean) => {
  const giveUpAt = Date.now() + WAIT_MS;
  while (!isReady()) {
    if (Date.now() > giveUpAt) throw new Error(`gave up waiting for ${what}`);
    await Bun.sleep(25);
  }
};
const latestRecent = () => fromTalos.flatMap((message) => (message.type === "folders" ? [message.recentFolders.map(({ path }) => path)] : [])).at(-1);
const answerTo = (requestId: string) => fromTalos.find((message) => "requestId" in message && message.requestId === requestId);

test(
  "a start from the page puts its folder first, a refused one doesn't, and one no longer allowed isn't sent",
  async () => {
    const serverUrl = `ws://127.0.0.1:${server.port}`;
    ["web", "api"].forEach((name) => mkdirSync(join(code, name)));
    writeFileSync(join(home, "credentials.json"), JSON.stringify({ serverUrl, machineKey: "k", machineName: "m" }));
    writeFileSync(join(home, "folders.json"), JSON.stringify([{ folderName: "code", path: code }]));
    writeFileSync(join(home, "recent-folders.json"), "not a list");
    const connect = new URL("../../connect.ts", import.meta.url).pathname;
    const talos = Bun.spawn([process.execPath, "-e", `import { runConnect } from ${JSON.stringify(connect)}; await runConnect();`], {
      env: { ...process.env, TALOS_HOME: home, TALOS_SERVER_URL: serverUrl },
      stdout: "ignore",
      stderr: "ignore",
    });
    stopTalos = () => talos.kill();
    await waitFor("the folders, despite the broken file", () => latestRecent()?.length === 0);

    const start = async (sessionId: string, subfolderPath: string[]) => {
      machineSocket?.send(JSON.stringify({ type: "start-session", sessionId, name: sessionId, place: { folderName: "code", folderPath: code, subfolderPath }, requestId: sessionId }));
      await waitFor(`${sessionId}'s answer`, () => answerTo(sessionId) !== undefined);
      return answerTo(sessionId)?.type;
    };
    expect(await start("one", ["web"])).toBe("session-started");
    await waitFor("web", () => latestRecent()?.[0] === join(code, "web"));
    expect(await start("refused", [])).toBe("start-failed");
    expect(await start("two", ["api"])).toBe("session-started");
    await waitFor("api", () => latestRecent()?.[0] === join(code, "api"));
    expect(latestRecent()).toEqual([join(code, "api"), join(code, "web")]);

    const file = join(home, "recent-folders.json");
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(file, "utf8"))).toHaveLength(2);

    writeFileSync(join(home, "folders.json"), JSON.stringify([{ folderName: "web", path: join(code, "web") }]));
    await waitFor("api to go", () => latestRecent()?.length === 1);
    expect(latestRecent()).toEqual([join(code, "web")]);
  },
  40_000,
);
