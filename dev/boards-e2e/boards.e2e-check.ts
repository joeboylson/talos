// A task taken through a small workflow end to end: the server's board routes
// on the AWS emulator, served for real, and this machine's `talos boards` and
// `talos tasks` commands, with a fake worker in place of Claude Code. Run by
// `make test-db` (with the emulator up); its own TALOS_HOME, so nothing of a
// real talos is touched.
import { afterAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BunRequest } from "bun";

const scratch = await realpath(await mkdtemp(join(tmpdir(), "talos-boards-e2e-")));
process.env.TALOS_HOME = join(scratch, "talos-home");

// Loaded after TALOS_HOME is set: talos reads it when it starts.
const { createBoardRoutes } = await import("../../talos-server/src/board-routes");
const { createBoardsTable } = await import("../../talos-server/src/boards-table");
const { buildTableName, createDocumentClient, createEmulatorTables } = await import("../../talos-server/src/dynamo");
const { createMachineRoutes } = await import("../../talos-server/src/machine-routes");
const { createMachinesTable } = await import("../../talos-server/src/machines-table");
const { createRequestChecks } = await import("../../talos-server/src/request-checks");
const { createDeviceKey, formatDeviceKey } = await import("../../talos-server/src/talos-pairing");
const { hashSecret } = await import("../../talos-server/src/utils/crypto");
const { fakeSignInsTable, personIdOf, testConfig, testRequest } = await import("../../talos-server/src/tests/helpers/fakes");
const { runBoardsCommand, runSandboxed } = await import("../../talos/src/boards");
const { endManagerSession, runManagersCommand } = await import("../../talos/src/managers");
const { talkThrough } = await import("../../talos/src/ask");
const { parseArgs } = await import("../../talos/src/cli");
const { isBoardsCommand, isManagersCommand, parseCommand } = await import("../../talos/src/commands");
const { addFolder, changeFolders } = await import("../../talos/src/folders");
type RunWorkerInput = import("../../talos/src/talos-workers").RunWorkerInput;
type ManagerSessions = import("../../talos/src/managers").ManagerSessions;
type WorkerResult = import("../../talos/src/talos-workers").WorkerResult;
type BoardView = import("../../talos-shared/src").BoardView;
type BoardsDeps = import("../../talos/src/boards").BoardsDeps;

const quietLog = { event: () => {}, detail: () => {}, warn: () => {} };
const TABLE_PREFIX = `test-e2e-${Date.now()}-`;
await createEmulatorTables(TABLE_PREFIX, quietLog);
const documentClient = createDocumentClient(true);
const machinesTable = createMachinesTable(documentClient, buildTableName(TABLE_PREFIX, "machines"));
const boardsTable = createBoardsTable(documentClient, buildTableName(TABLE_PREFIX, "boards"));
const machineKey = createDeviceKey();
const JOE = 2;
await machinesTable.saveMachine({ machineId: machineKey.deviceId, machineName: "e2e-mac", ownerPersonId: personIdOf(JOE), keyHash: hashSecret(machineKey.secret), pairedAtMs: 0 });

// Every call is the machine's, but approvals: those are Joe's, signed in.
const checks = createRequestChecks(testConfig, fakeSignInsTable([JOE]).table);
const machineRoutes = createMachineRoutes(machinesTable, checks, {} as never, quietLog);
const routes = createBoardRoutes(boardsTable, machinesTable, checks, machineRoutes.findMachineForRequest, quietLog);
const LOCAL = "127.0.0.1";
const at = (handler: (request: BunRequest, clientAddress: string) => Promise<Response>) => (request: BunRequest) => handler(request, LOCAL);
const server = Bun.serve({
  port: 0,
  routes: {
    "/api/boards": { GET: at(routes.list), POST: at(routes.create) },
    "/api/boards/:board": { GET: at(routes.show) },
    "/api/boards/:board/tasks": { POST: at(routes.addTask) },
    "/api/boards/:board/tasks/:task/signal": { POST: at(routes.signal) },
    "/api/boards/:board/tasks/:task/give": { POST: at(routes.give) },
    "/api/boards/:board/tasks/:task/hand-back": { POST: at(routes.handBack) },
    "/api/boards/:board/tasks/:task/report": { POST: at(routes.report) },
    "/api/managers": { GET: at(routes.managers.list), POST: at(routes.managers.add) },
    "/api/managers/:manager/start": { POST: at(routes.managers.start) },
    "/api/managers/:manager/stop": { POST: at(routes.managers.stop) },
    "/api/managers/:manager/next": { POST: at(routes.managers.next) },
    "/api/managers/:manager/tune": { POST: at(routes.managers.tune) },
    "/api/managers/:manager/suggest": { POST: at(routes.managers.suggest) },
    "/api/managers/:manager/tasks/:task/step": { POST: at(routes.managers.step) },
    "/api/managers/:manager/tasks/:task/claim": { POST: at(routes.managers.claim) },
    "/api/managers/:manager/tasks/:task/report": { POST: at(routes.managers.report) },
    "/api/managers/:manager/tasks/:task/hand-back": { POST: at(routes.managers.handBack) },
  },
});
afterAll(() => server.stop(true));

// The folder the task's steps run in, on this machine's list.
const workFolder = join(scratch, "website");
await Bun.write(join(workFolder, "index.html"), "<h1>hi</h1>");
const added = await changeFolders((folders) => addFolder(folders, workFolder));
if ("problem" in added) throw new Error(added.problem);

const WORKFLOW = `setup: echo set up >> set-up.txt
facts:
  files: ls
steps:
  review:
    worker: read
    instructions: Read index.html and say what it shows.
    next: [check]
  check:
    run: test -f index.html && echo "index.html is there"
    next: [approve]
  approve:
    wait: go-ahead
    next: [done]
`;
const workflowFile = join(scratch, "site.yaml");
await writeFile(workflowFile, WORKFLOW);

// The fake worker sends back the assignment it was given, finished.
const workerMessages: string[] = [];
const fakeWorker = async (input: RunWorkerInput): Promise<WorkerResult> => {
  workerMessages.push(input.message);
  const assignment = JSON.parse([...input.message.matchAll(/```json\n([\s\S]*?)\n```/g)].at(-1)![1]!);
  const report = { ...assignment, status: "completed", output: [{ type: { text: "summary" }, valueString: "it shows a heading" }, { type: { text: "note" }, valueString: "question: should it say more?" }] };
  return { outcome: "finished", reply: `Done.\n\`\`\`json\n${JSON.stringify(report)}\n\`\`\``, turnedDown: [], toolsOffered: [], usage: null, seconds: 1 };
};
const deps: BoardsDeps = {
  runWorker: fakeWorker,
  findClaudeCode: () => "claude",
  readStdin: async () => "",
  readLink: async () => ({ origin: `http://localhost:${server.port}`, machineKey: formatDeviceKey({ deviceId: machineKey.deviceId, secret: machineKey.secret }) }),
  runCommand: runSandboxed,
};

const said: string[] = [];
const told: string[] = [];
talkThrough({ isPersonThere: () => false, askYesNo: async () => false, askChoice: async () => null, askText: async () => null, say: (text) => said.push(text), tell: (text) => told.push(text), showDetails: () => {} });

const talosWith = async (using: typeof deps, ...argv: string[]) => {
  const { words, flags } = parseArgs(argv);
  const command = parseCommand(words);
  if (!isBoardsCommand(command)) throw new Error(`not a boards command: ${argv.join(" ")}`);
  await runBoardsCommand(command, flags, using);
};
const talos = (...argv: string[]) => talosWith(deps, ...argv);
// Joe, signed in on the page, sends a signal.
const signalAsJoe = (taskId: string, name: string) =>
  routes.signal(testRequest({ method: "POST", githubId: JOE, body: { name }, params: { board: "site", task: taskId } }), LOCAL);
const boardView = async (): Promise<BoardView> => {
  said.length = 0;
  await talos("boards", "site", "--json");
  return JSON.parse(said.join("\n")) as BoardView;
};
const stepOf = async (taskId: string) => (await boardView()).tasks.find((task) => task.id === taskId)?.step;

test("a task goes through a worker step, a command step and a wait to done", async () => {
  await talos("boards", "add", "site", "--workflow", workflowFile);
  await talos("tasks", "T1", "add", "--board", "site", "Check the home page", "--ref", `folder=${added.folder.folderName}`);
  expect(await stepOf("T1")).toBe("review");

  await talos("tasks", "T1", "step");
  expect(workerMessages[0]).toContain('You are working task T1 "Check the home page", at the review step.');
  expect(workerMessages[0]).toContain("- files (a fact):\n  index.html\n  set-up.txt");
  expect(told).toContain("talos: question for the board's owner: q1: should it say more?");
  expect(await stepOf("T1")).toBe("check");

  await talos("tasks", "T1", "step");
  expect(await stepOf("T1")).toBe("approve");

  await talos("tasks", "T1", "step");
  expect(told.at(-1)).toContain("waits at approve: signal go-ahead has not arrived");

  await expect(talos("tasks", "T1", "signal", "go-ahead")).rejects.toThrow("only a signed-in person approves");
  expect((await signalAsJoe("T1", "go-ahead")).status).toBe(200);
  const view = await boardView();
  expect(view.tasks[0]).toMatchObject({ id: "T1", step: "done", how: "done" });
  // Setup ran once for T1, however many of its steps this machine took.
  expect(await Bun.file(join(workFolder, "set-up.txt")).text()).toBe("set up\n");
});

test("a worker that can't start hands its claim straight back", async () => {
  await talos("tasks", "T3", "add", "--board", "site", "No Claude here", "--ref", `folder=${added.folder.folderName}`);
  await talosWith({ ...deps, findClaudeCode: () => null }, "tasks", "T3", "step");
  // The step failing sets talos's exit code, which would be this test run's.
  expect(process.exitCode).toBe(1);
  process.exitCode = 0;
  expect(told.at(-1)).toContain("T3's step wasn't done; it's back on the board");
  expect((await boardView()).tasks.find((task) => task.id === "T3")?.claimedBy).toBeUndefined();
});

test("a task with no folder reference is turned down before its step is taken", async () => {
  await talos("tasks", "T2", "add", "--board", "site", "No folder");
  await expect(talos("tasks", "T2", "step")).rejects.toThrow("T2 has no folder reference");
  expect((await boardView()).tasks.find((task) => task.id === "T2")?.claimedBy).toBeUndefined();
});

test("a manager without workers claims a step, does it, reports it, and is refused outside its scope", async () => {
  await talos("tasks", "T4", "add", "--board", "site", "Check it again", "--ref", `folder=${added.folder.folderName}`);
  const added4 = await routes.managers.add(testRequest({ method: "POST", githubId: JOE, body: { name: "solo", board: "site", scope: { tasks: ["T4"] }, workers: false } }), LOCAL);
  expect(added4.status).toBe(201);
  const machineHeaders = { authorization: `Bearer ${formatDeviceKey({ deviceId: machineKey.deviceId, secret: machineKey.secret })}` };
  const startRequest = Object.assign(new Request("http://x/", { method: "POST", headers: machineHeaders, body: JSON.stringify({ sessionId: "s-solo" }) }), { params: { manager: "solo" } }) as unknown as BunRequest;
  const { token } = (await (await routes.managers.start(startRequest, LOCAL)).json()) as { token: string };
  // What `talos managers solo start` writes before it starts the manager's Claude Code.
  await mkdir(join(scratch, "talos-home", "managers"), { recursive: true });
  await writeFile(join(scratch, "talos-home", "managers", "solo.json"), JSON.stringify({ name: "solo", token, sessionId: "s-solo", folder: workFolder, claims: {} }));
  const asManager: BoardsDeps = { ...deps, readLink: async () => ({ ...(await deps.readLink()), managerToken: token }) };
  const manager = async (...argv: string[]) => {
    const { words, flags } = parseArgs(argv);
    const command = parseCommand(words);
    if (!isManagersCommand(command)) throw new Error(`not a managers command: ${argv.join(" ")}`);
    await runManagersCommand(command, flags, asManager);
  };

  said.length = 0;
  await manager("managers", "solo", "claim", "T4");
  const briefing = said.join("\n");
  expect(briefing).toContain(`Claimed T4 at review. Work in: ${workFolder}`);
  expect(briefing).toContain("This is a read step");
  const assignment = JSON.parse([...briefing.matchAll(/```json\n([\s\S]*?)\n```/g)].at(-1)![1]!);
  const reportFile = join(workFolder, "talos-report-T4.json");
  await writeFile(reportFile, JSON.stringify({ ...assignment, status: "completed", executionPeriod: { start: assignment.executionPeriod.start, end: new Date().toISOString() }, output: [{ type: { text: "summary" }, valueString: "still a heading" }] }));
  await manager("managers", "solo", "report", "T4", reportFile);
  expect(await Bun.file(reportFile).exists()).toBe(false);
  expect(await stepOf("T4")).toBe("check");
  await manager("managers", "solo", "step", "T4");
  expect(await stepOf("T4")).toBe("approve");

  await expect(manager("managers", "solo", "step", "T3")).rejects.toThrow("outside solo's scope");
  await expect(manager("managers", "solo", "report", "T4", join(scratch, "site.yaml"))).rejects.toThrow("hasn't claimed T4");

  // Phase 5: nothing is corrected yet, so no candidate; a suggestion from a
  // file in its folder waits for Joe, who accepts it on the page, and the
  // step's instructions in the board's workflow end with its line.
  said.length = 0;
  await manager("managers", "solo", "tune", "--json");
  expect(JSON.parse(said.join("\n"))).toEqual({ candidate: null, pending: null });
  const suggestionFile = join(workFolder, "talos-suggestion.json");
  await writeFile(suggestionFile, JSON.stringify({ step: "review", problem: "it misses the title", evidence: ["T4 sent back"], change: "Check the page title too.", why: "the title was missed twice" }));
  await expect(manager("managers", "solo", "suggest", join(scratch, "site.yaml"))).rejects.toThrow("a suggestion is a file in solo's folder");
  await manager("managers", "solo", "suggest", "talos-suggestion.json");
  expect(await Bun.file(suggestionFile).exists()).toBe(false);
  expect((await boardView()).suggestion).toMatchObject({ step: "review", change: "Check the page title too.", by: "manager:solo" });
  await writeFile(suggestionFile, JSON.stringify({ step: "review", problem: "x", evidence: [], change: "Another line.", why: "y" }));
  await expect(manager("managers", "solo", "suggest", "talos-suggestion.json")).rejects.toThrow("one suggestion at a time");
  const machineAccept = Object.assign(new Request("http://x/", { method: "POST", headers: machineHeaders }), { params: { board: "site" } }) as unknown as BunRequest;
  expect((await routes.acceptSuggestion(machineAccept, LOCAL)).status).toBe(403);
  const { atIso, change } = (await boardView()).suggestion!;
  expect((await routes.acceptSuggestion(testRequest({ method: "POST", githubId: JOE, params: { board: "site" }, body: { atIso, change } }), LOCAL)).status).toBe(200);
  expect((await boardView()).suggestion).toBeUndefined();
  const stored = (await boardsTable.listOwnBoards(personIdOf(JOE))).find((record) => record.boardName === "site")!;
  expect(JSON.parse(stored.boardJson).workflow.steps.review.instructions).toEndWith("Read index.html and say what it shows.\nCheck the page title too.");
});

test("talos starts a manager as a locked session with its token, its own tools and its hook, and the server hears when it ends", async () => {
  type Started = { sessionId: string; folderName: string; path: string; options: Parameters<ManagerSessions["start"]>[3] };
  const seen: { started?: Started; sent?: string; fileWhileRunning?: string } = {};
  const sessions: ManagerSessions = {
    ensureRunning: async () => {},
    isRunning: async () => true,
    sessions: async () => [],
    start: async (sessionId, folderName, path, options) => {
      seen.started = { sessionId, folderName, path, options };
      seen.fileWhileRunning = await Bun.file(join(scratch, "talos-home", "managers", "lead.json")).text();
      return { ok: true };
    },
    send: async (_sessionId, text) => {
      seen.sent = text;
      return { ok: true };
    },
    stop: async () => ({ ok: true }),
  };
  const run = async (...argv: string[]) => {
    const { words, flags } = parseArgs(argv);
    const command = parseCommand(words);
    if (!isManagersCommand(command)) throw new Error(`not a managers command: ${argv.join(" ")}`);
    await runManagersCommand(command, flags, deps, sessions);
  };
  await run("managers", "add", "lead", "--board", "site", "--types", "task", "--limit-hours", "1");
  // Where it says the session is: the machine's name, from its credentials.
  process.env.TALOS_SERVER_URL = `http://localhost:${server.port}`;
  await writeFile(join(scratch, "talos-home", "credentials.json"), JSON.stringify({ serverUrl: process.env.TALOS_SERVER_URL, machineKey: "unused", machineName: "e2e-mac" }));
  said.length = 0;
  await run("managers", "lead", "start", workFolder, "--confirm-edit", workFolder, "--model", "haiku");
  const { sessionId, path, options } = seen.started!;
  const token = JSON.parse(seen.fileWhileRunning!).token as string;
  expect(path).toBe(workFolder);
  expect(options?.locked).toMatchObject({ tools: ["Bash", "Read", "Grep", "Glob", "Write"], allowedTools: ["Bash(talos managers lead:*)", "Write"], stopAfterMs: 3_600_000, model: "haiku", env: { TALOS_MANAGER_NAME: "lead", TALOS_MANAGER_TOKEN: token } });
  expect(JSON.stringify(options?.locked?.settings)).toContain("managers' 'hook'");
  expect(JSON.stringify(options?.locked?.settings)).not.toContain(token);
  expect(seen.sent).toContain("Your scope: only of type task.");
  expect(seen.sent).not.toContain(token);
  expect(said).toContain(`started talos:machines:e2e-mac:sessions:${sessionId}`);
  said.length = 0;
  await run("managers", "--json");
  expect(JSON.parse(said.join("\n"))).toContainEqual(expect.objectContaining({ name: "lead", isRunning: true, sessionId }));

  // The session ends (Stop on the page, or its hours): the server hears it, and the file goes.
  await endManagerSession(sessionId, deps.readLink);
  expect(await Bun.file(join(scratch, "talos-home", "managers", "lead.json")).exists()).toBe(false);
  said.length = 0;
  await run("managers", "--json");
  expect(JSON.parse(said.join("\n"))).toContainEqual(expect.objectContaining({ name: "lead", isRunning: false }));
});
