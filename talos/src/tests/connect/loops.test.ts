import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { MachineToServer, SessionSummary } from "talos-shared";

// Real talos (runConnect, in its own process) between a stand-in session
// runner and a stand-in server that plays the page's loop commands.
const home = mkdtempSync(join(tmpdir(), "talos-connect-loops-"));
const web = { sessionId: "web", name: "web", folderName: "proj", path: "/work", state: "idle", asks: {}, openOutputs: [] };
const runner = Bun.serve({
  unix: join(home, "runner.sock"),
  fetch(request) {
    const path = new URL(request.url).pathname;
    if (path === "/health") return new Response("ok");
    if (path === "/sessions") return Response.json([web]);
    if (path !== "/events") return new Response("?", { status: 404 });
    const line = JSON.stringify({ type: "sessions", sessions: [web] });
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
  rmSync(home, { recursive: true, force: true });
});

const WAIT_MS = 5000;
const waitFor = async (what: string, isReady: () => boolean) => {
  const giveUpAt = Date.now() + WAIT_MS;
  while (!isReady()) {
    if (Date.now() > giveUpAt) throw new Error(`gave up waiting for ${what}`);
    await Bun.sleep(25);
  }
};
const latestWeb = (): SessionSummary | undefined => fromTalos.flatMap((message) => (message.type === "sessions" ? [message.sessions] : [])).at(-1)?.[0];
const errorFor = (requestId: string) => fromTalos.find((message) => message.type === "error" && message.requestId === requestId);

test(
  "the page starts a loop, sees one changed elsewhere, hears a refusal and stops it",
  async () => {
    const serverUrl = `ws://127.0.0.1:${server.port}`;
    writeFileSync(join(home, "credentials.json"), JSON.stringify({ serverUrl, machineKey: "k", machineName: "m" }));
    writeFileSync(join(home, "folders.json"), "[]");
    const connect = new URL("../../connect.ts", import.meta.url).pathname;
    const talos = Bun.spawn([process.execPath, "-e", `import { runConnect } from ${JSON.stringify(connect)}; await runConnect();`], {
      env: { ...process.env, TALOS_HOME: home, TALOS_SERVER_URL: serverUrl },
      stdout: "ignore",
      stderr: "ignore",
    });
    stopTalos = () => talos.kill();
    await waitFor("the session", () => latestWeb() !== undefined);
    const send = (command: object) => machineSocket?.send(JSON.stringify(command));
    const change = { action: "start", message: { text: "check the build" }, schedule: "0 * * * *", limit: { runs: 3 } };
    const loopFile = join(home, "loops", "web.json");

    send({ type: "save-loop", sessionId: "web", change: { ...change, schedule: "hourly" }, requestId: "bad-schedule" });
    await waitFor("the refusal", () => errorFor("bad-schedule") !== undefined);
    expect(errorFor("bad-schedule")).toMatchObject({ message: expect.stringContaining("isn't a cron schedule") });
    expect(existsSync(loopFile)).toBe(false);

    send({ type: "save-loop", sessionId: "gone", change, requestId: "no-session" });
    await waitFor("the refusal", () => errorFor("no-session") !== undefined);
    expect(existsSync(join(home, "loops", "gone.json"))).toBe(false);

    send({ type: "save-loop", sessionId: "web", change });
    await waitFor("the new loop", () => latestWeb()?.loop !== undefined);
    expect(latestWeb()?.loop).toMatchObject({ message: { text: "check the build" }, limit: { runs: 3 }, sentRuns: 0, hasEnded: false, nextRunMs: expect.any(Number) });

    // As the talos command changes it, from its own process.
    writeFileSync(loopFile, JSON.stringify({ ...JSON.parse(readFileSync(loopFile, "utf8")), schedule: "*/5 * * * *" }));
    await waitFor("the change made elsewhere", () => latestWeb()?.loop?.schedule === "*/5 * * * *");

    send({ type: "stop-loop", sessionId: "web" });
    await waitFor("the loop to go", () => latestWeb()?.loop === undefined);
    expect(existsSync(loopFile)).toBe(false);
  },
  30_000,
);
