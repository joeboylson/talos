import { afterAll, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Real talos (runConnect) between a stand-in session runner that turns every
// request down and a stand-in server that plays the page's commands: whatever
// the owner tried and couldn't do comes back to the page as an error.
const home = realpathSync(mkdtempSync(join(tmpdir(), "talos-refusals-")));
const REFUSALS: Record<string, { code: string; reason: string }> = {
  "/sessions": { code: "folder-not-allowed", reason: "That folder isn't allowed" },
  "/sessions/web/send": { code: "not-sendable", reason: "That message can't be sent" },
  "/sessions/web/stop": { code: "no-such-session", reason: "No such session" },
  "/sessions/web/answer": { code: "closed", reason: "That question closed" },
  // A code this talos doesn't know yet.
  "/sessions/web/ask": { code: "made-up-later", reason: "?" },
};
const runner = Bun.serve({
  unix: join(home, "runner.sock"),
  fetch(request) {
    const path = new URL(request.url).pathname;
    if (path === "/health") return new Response("ok");
    if (path === "/events") {
      const line = JSON.stringify({ type: "sessions", sessions: [{ sessionId: "web", name: "web", folderName: "proj", path: "/work", state: "idle", asks: {}, openOutputs: [] }] });
      return new Response(new ReadableStream({ start: (controller) => controller.enqueue(new TextEncoder().encode(`${line}\n`)) }));
    }
    const refusal = REFUSALS[path];
    return refusal ? Response.json(refusal, { status: 409 }) : new Response("?", { status: 404 });
  },
});
const fromTalos: { type: string; message?: string; sessions?: unknown[] }[] = [];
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

test(
  "whatever is turned down, for any reason, is answered",
  async () => {
    const serverUrl = `ws://127.0.0.1:${server.port}`;
    writeFileSync(join(home, "credentials.json"), JSON.stringify({ serverUrl, machineKey: "k", machineName: "m" }));
    writeFileSync(join(home, "folders.json"), JSON.stringify([{ folderName: "proj", path: home }]));
    // Its own process, so it reads this home and no other test's settings.
    const connect = new URL("../../connect.ts", import.meta.url).pathname;
    const talos = Bun.spawn([process.execPath, "-e", `import { runConnect } from ${JSON.stringify(connect)}; await runConnect();`], {
      env: { ...process.env, TALOS_HOME: home, TALOS_SERVER_URL: serverUrl },
      stdout: "ignore",
      stderr: "ignore",
    });
    stopTalos = () => talos.kill();
    while (!fromTalos.some((message) => message.type === "sessions" && (message.sessions?.length ?? 0) > 0)) await Bun.sleep(50);
    const commands = [
      { type: "send-to-session", sessionId: "web", text: "hi", images: [] },
      { type: "stop-session", sessionId: "web" },
      { type: "answer-output", sessionId: "web", outputId: "o1", choice: 0 },
      { type: "ask-for-output", sessionId: "web", kind: "status" },
    ];
    const told = [];
    for (const command of commands) {
      const before = fromTalos.length;
      machineSocket?.send(JSON.stringify(command));
      const giveUpAt = Date.now() + 3000;
      while (!fromTalos.slice(before).some(({ type }) => type === "error") && Date.now() < giveUpAt) await Bun.sleep(25);
      told.push(fromTalos.slice(before).find(({ type }) => type === "error")?.message ?? "NOTHING");
    }
    // A command with a request id gets its refusal back under the same id.
    const beforeAnswer = fromTalos.length;
    machineSocket?.send(JSON.stringify({ type: "answer-output", sessionId: "web", outputId: "o1", choice: 0, requestId: "req-9" }));
    const answerGiveUpAt = Date.now() + 3000;
    while (!fromTalos.slice(beforeAnswer).some(({ type }) => type === "error") && Date.now() < answerGiveUpAt) await Bun.sleep(25);
    expect(fromTalos.slice(beforeAnswer).find(({ type }) => type === "error")).toMatchObject({ requestId: "req-9" });
    // Starts and lists are answered by id, with a code and never a path.
    const answerTo = async (command: object) => {
      const sentBefore = fromTalos.length;
      machineSocket?.send(JSON.stringify({ ...command, requestId: "req-10" }));
      const giveUp = Date.now() + 3000;
      const find = () => fromTalos.slice(sentBefore).find((message) => Reflect.get(message, "requestId") === "req-10");
      while (!find() && Date.now() < giveUp) await Bun.sleep(25);
      expect(JSON.stringify(find())).not.toContain(home);
      return find();
    };
    const place = { folderName: "proj", folderPath: home, subfolderPath: [] };
    const start = { type: "start-session", sessionId: "web2", name: "web 2", place };
    expect(await answerTo(start)).toMatchObject({ type: "start-failed", problem: "not-allowed" });
    expect(await answerTo({ ...start, place: { ...place, folderName: "nowhere" } })).toMatchObject({ type: "start-failed", problem: "not-allowed" });
    expect(await answerTo({ ...start, place: { ...place, subfolderPath: ["gone"] } })).toMatchObject({ type: "start-failed", problem: "missing" });
    expect(await answerTo({ type: "list-subfolders", place: { ...place, subfolderPath: ["gone"] } })).toMatchObject({ type: "subfolders", problem: "missing" });
    expect(await answerTo({ type: "list-subfolders", place })).toMatchObject({ type: "subfolders", names: expect.any(Array), hasMore: false });
    // The runner answered nonsense, so it may have started.
    REFUSALS["/sessions"] = { code: "made-up-later", reason: "?" };
    expect(await answerTo(start)).toMatchObject({ type: "start-failed", problem: "unknown" });
    // Neither does a folder list talos can't read, or isn't allowed to. Root
    // reads any file, so the second can't be checked where tests run as root.
    writeFileSync(join(home, "folders.json"), '[{"folderName":"proj"');
    expect(await answerTo(start)).toMatchObject({ type: "start-failed", problem: "failed" });
    expect(await answerTo({ type: "list-subfolders", place })).toMatchObject({ type: "subfolders", problem: "failed" });
    if (process.getuid?.() !== 0) {
      chmodSync(join(home, "folders.json"), 0o000);
      expect(await answerTo(start)).toMatchObject({ type: "start-failed", problem: "unreadable" });
    }
    expect(told).toEqual([
      "That message can't be sent",
      "No such session",
      "That question closed",
      "That didn't reach the session runner; try again",
    ]);
  },
  30_000,
);
