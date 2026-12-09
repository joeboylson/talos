import { expect, test } from "bun:test";
import { SERVER_LIMITS } from "../../limits";
import { createConnections, type SocketData } from "../../connections";
import type { MachinesTable } from "../../machines-table";
import { fakeSocket, machineData, pageData, parsedMessages, quietLog, stillSignedIn } from "../helpers/fakes";

// Listing subfolders and starting in them: Joe has two machines and two pages, Eve a page.
const machinesTable = {
  listOwnMachines: async () => ["mac", "spark"].map((machineId) => ({ machineId, machineName: machineId, ownerPersonId: "joe", keyHash: "h", pairedAtMs: 0 })),
} as unknown as MachinesTable;
type Socket = ReturnType<typeof fakeSocket>;

const PLACE = { folderName: "code", folderPath: "/x/code", subfolderPath: ["apps", "Secret Client"] };
const LIST = { type: "list-subfolders", machineId: "mac", place: PLACE, requestId: "page-list" };
const START = { type: "start-session", machineId: "mac", place: PLACE, requestId: "page-start" };
const FOLDERS = { type: "folders", folders: [{ folderName: "code", path: "/x/code" }], recentFolders: [{ path: "/x/code/web", startedAtMs: 1 }] };
const NO_SESSIONS = { type: "sessions", sessions: [] };

const setUp = async ({ reports = [FOLDERS, NO_SESSIONS] as unknown[] } = {}) => {
  const logged: string[] = [];
  const log = { ...quietLog, event: (line: string) => void logged.push(line), detail: (line: string) => void logged.push(line), warn: (line: string) => void logged.push(line) };
  const { websocketHandlers } = createConnections(machinesTable, stillSignedIn, log, 0);
  const handlers = websocketHandlers as unknown as Record<string, (...args: unknown[]) => void>;
  const send = (socket: Socket, message: unknown) => handlers.message?.(socket, JSON.stringify(message));
  const open = async (data: SocketData) => {
    const socket = fakeSocket(data);
    handlers.open?.(socket);
    await Bun.sleep(0);
    return socket;
  };
  const machine = await open(machineData("mac", "joe"));
  const spark = await open(machineData("spark", "joe"));
  reports.forEach((report) => send(machine, report));
  const [page, otherPage, evePage] = [await open(pageData("joe")), await open(pageData("joe")), await open(pageData("eve"))];
  const lastTo = (socket: Socket) => parsedMessages(socket.record.sent).filter(({ type }) => type !== "machines").at(-1);
  const answersTo = (socket: Socket) => parsedMessages(socket.record.sent).filter(({ type }) => ["subfolders", "session-started", "start-failed", "image", "error"].includes(String(type)));
  return { handlers, logged, send, open, machine, spark, page, otherPage, evePage, lastTo, answersTo };
};

test("a list goes to the machine under the server's own id, and its answer only to the page that asked", async () => {
  const { send, machine, page, otherPage, evePage, lastTo, answersTo, open } = await setUp();
  send(page, { ...LIST, search: "web", after: "app", isAhead: true });
  const sent = lastTo(machine);
  expect(sent).toEqual({ type: "list-subfolders", place: PLACE, search: "web", after: "app", isAhead: true, requestId: expect.any(String) });
  expect(sent?.requestId).not.toBe("page-list");
  const answer = { type: "subfolders", names: ["web"], hasMore: false };
  send(machine, { ...answer, requestId: sent?.requestId });
  expect(answersTo(page)).toEqual([{ ...answer, requestId: "page-list" }]);
  // A second answer, a made-up one and one for nobody are all dropped.
  send(machine, { ...answer, requestId: sent?.requestId });
  send(machine, { ...answer, requestId: "page-list" });
  expect(answersTo(page)).toHaveLength(1);
  expect([answersTo(otherPage), answersTo(evePage), answersTo(await open(pageData("joe")))]).toEqual([[], [], []]);
});

test("an answer has to come from the machine it went to, and be what was asked for", async () => {
  const { send, machine, spark, page, lastTo, answersTo } = await setUp();
  send(page, START);
  const { requestId, sessionId } = lastTo(machine)!;
  send(spark, { type: "start-failed", problem: "slow", requestId });
  send(machine, { type: "subfolders", names: [], hasMore: false, requestId });
  send(machine, { type: "session-started", sessionId: "other", requestId });
  expect(answersTo(page)).toEqual([]);
  send(machine, { type: "session-started", sessionId, requestId });
  expect(answersTo(page)).toEqual([{ type: "session-started", sessionId, requestId: "page-start" }]);
});

test.each([
  ["list-subfolders", LIST, "subfolders"],
  ["start-session", START, "start-failed"],
])("%s that can't go ahead is answered with a code, and reaches no machine", async (_name, request, type) => {
  const { send, machine, page, evePage, lastTo } = await setUp();
  const sentBefore = machine.record.sent.length;
  const problemFor = (socket: Socket, change: object) => {
    send(socket, { ...request, ...change });
    expect(lastTo(socket)).toMatchObject({ type, requestId: request.requestId });
    return lastTo(socket)?.problem;
  };
  expect(problemFor(evePage, {})).toBe("offline");
  expect(problemFor(page, { machineId: "nope" })).toBe("offline");
  expect(problemFor(page, { machineId: "spark" })).toBe("not-ready");
  expect(problemFor(page, { place: { ...PLACE, subfolderPath: [".."] } })).toBe("invalid");
  expect(problemFor(page, { place: { ...PLACE, subfolderPath: ["a/b"] } })).toBe("invalid");
  expect(problemFor(page, { place: { ...PLACE, folderName: "../x" } })).toBe("invalid");
  expect(problemFor(page, { place: { ...PLACE, folderName: "other" } })).toBe("not-allowed");
  // The name has moved to another folder since the page saw it.
  expect(problemFor(page, { place: { ...PLACE, folderPath: "/x/old" } })).toBe("not-allowed");
  expect(machine.record.sent.length).toBe(sentBefore);
});

test("lists need the machine's folders; starts need its sessions too", async () => {
  const { send, machine, page, lastTo } = await setUp({ reports: [FOLDERS] });
  send(page, LIST);
  expect(lastTo(machine)?.type).toBe("list-subfolders");
  send(page, START);
  expect(lastTo(page)).toMatchObject({ type: "start-failed", problem: "not-ready" });
});

test("a report of one thing doesn't make the other look empty, and a reconnect resets only whether folders are ready", async () => {
  const { send, open, page, machine } = await setUp({ reports: [NO_SESSIONS] });
  const macIn = (socket: Socket) =>
    (parsedMessages(socket.record.sent).filter(({ type }) => type === "machines").at(-1)?.machines as { machineId: string }[]).find(({ machineId }) => machineId === "mac");
  await Bun.sleep(5);
  expect(macIn(page)).toMatchObject({ folders: null, sessions: [], areFoldersReady: false });
  send(machine, FOLDERS);
  await Bun.sleep(5);
  expect(macIn(page)).toMatchObject({ folders: FOLDERS.folders, recentFolders: FOLDERS.recentFolders, areFoldersReady: true });
  await open(machineData("mac", "joe"));
  await Bun.sleep(5);
  expect(macIn(page)).toMatchObject({ folders: FOLDERS.folders, recentFolders: FOLDERS.recentFolders, areFoldersReady: false });
});

test("a start is named after its subfolder, as written, and each gets a new id", async () => {
  const { send, machine, page, lastTo } = await setUp();
  const start = () => {
    send(page, START);
    return lastTo(machine)!;
  };
  const first = start();
  expect(first).toMatchObject({ type: "start-session", place: PLACE, name: "Secret Client" });
  expect(first.sessionId).toMatch(/^[0-9a-f-]{36}$/);
  expect(start().sessionId).not.toBe(first.sessionId);
});

test("too many starts at once is busy", async () => {
  const { send, page, lastTo } = await setUp();
  for (let at = 0; at <= SERVER_LIMITS.maxStartingSessions; at += 1) send(page, START);
  expect(lastTo(page)).toMatchObject({ type: "start-failed", problem: "busy" });
});

test("a request the machine's socket drops is answered, and a dropped start frees its place", async () => {
  const sessions = { type: "sessions", sessions: [{ sessionId: "fix", name: "fix", folderName: "code", path: "/x/code", state: "idle" }] };
  const { send, machine, page, lastTo } = await setUp({ reports: [FOLDERS, sessions] });
  machine.record.isDropping = true;
  send(page, LIST);
  expect(lastTo(page)).toMatchObject({ type: "subfolders", requestId: "page-list", problem: "failed" });
  for (let at = 0; at <= SERVER_LIMITS.maxStartingSessions; at += 1) send(page, START);
  expect(lastTo(page)).toMatchObject({ type: "start-failed", requestId: "page-start", problem: "failed" });
  send(page, { type: "read-image", machineId: "mac", sessionId: "fix", imageId: "0b1f6a52-3c1d-4f5e-8a90-1234567890ab", requestId: "page-image" });
  expect(lastTo(page)).toEqual({ type: "image", requestId: "page-image", problem: "That message can't be sent" });
  send(page, { type: "send-to-session", machineId: "mac", sessionId: "fix", text: "hi", requestId: "page-send" });
  expect(lastTo(page)).toEqual({ type: "error", message: "That message can't be sent", requestId: "page-send" });
  machine.record.isDropping = false;
  send(page, START);
  expect(lastTo(machine)).toMatchObject({ type: "start-session" });
});

test("folder names, listed names and searches are never logged", async () => {
  const { send, machine, page, lastTo, logged } = await setUp();
  send(page, { ...LIST, search: "findme" });
  send(machine, { type: "subfolders", names: ["listed-name"], hasMore: false, requestId: lastTo(machine)?.requestId });
  send(page, START);
  expect(logged.some((line) => /Secret Client|listed-name|findme|apps/.test(line))).toBe(false);
  // The session's id is, but not its name, which comes from the subfolder's.
  expect(logged.some((line) => line.includes(lastTo(machine)!.sessionId as string))).toBe(true);
});

test("a page that closed gets nothing, and neither does anyone else", async () => {
  const { handlers, send, machine, page, otherPage, lastTo, answersTo } = await setUp();
  send(page, LIST);
  handlers.close?.(page);
  send(machine, { type: "subfolders", names: ["web"], hasMore: false, requestId: lastTo(machine)?.requestId });
  expect([answersTo(page), answersTo(otherPage)]).toEqual([[], []]);
});

test("a shown image goes only from its own machine to the page that asked", async () => {
  const sessions = { type: "sessions", sessions: [{ sessionId: "fix", name: "fix", folderName: "code", path: "/x/code", state: "idle" }] };
  const { send, machine, spark, page, otherPage, evePage, lastTo, answersTo } = await setUp({ reports: [FOLDERS, sessions] });
  const ask = { type: "read-image", machineId: "mac", sessionId: "fix", imageId: "0b1f6a52-3c1d-4f5e-8a90-1234567890ab", requestId: "page-image" };
  const sentBefore = machine.record.sent.length;
  send(evePage, ask);
  expect(answersTo(evePage)).toEqual([{ type: "image", requestId: "page-image", problem: "That machine isn't connected" }]);
  send(otherPage, { ...ask, sessionId: "gone" });
  expect(answersTo(otherPage)).toEqual([{ type: "image", requestId: "page-image", problem: "That session isn't running" }]);
  expect(machine.record.sent.length).toBe(sentBefore);

  send(page, ask);
  const sent = lastTo(machine);
  expect(sent).toEqual({ type: "read-image", sessionId: "fix", imageId: ask.imageId, requestId: expect.any(String) });
  expect(sent?.requestId).not.toBe("page-image");
  const answer = { type: "image", image: { mediaType: "image/png", dataBase64: "aGk=" } };
  send(spark, { ...answer, requestId: sent?.requestId });
  send(machine, { type: "subfolders", names: [], hasMore: false, requestId: sent?.requestId });
  expect(answersTo(page)).toEqual([]);
  send(machine, { ...answer, requestId: sent?.requestId });
  send(machine, { ...answer, requestId: sent?.requestId });
  expect(answersTo(page)).toEqual([{ ...answer, requestId: "page-image" }]);
  expect([answersTo(otherPage).length, answersTo(evePage).length]).toEqual([1, 1]);
});
