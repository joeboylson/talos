// A signed-in admin and made-up machines on the throwaway server, for the
// screenshots and the page tests: no real talos, and no Claude.
import type { AccountsShown, BoardQuestion, ContextUse, HandoffSettings, HandoffStage, LatestOutput, LoopShown, PermissionAsk, RecentFolder, ServerToMachine } from "../../talos-shared/src";
import { createDocumentClient } from "../../talos-server/src/dynamo";
import { createSessionToken } from "../../talos-server/src/talos-sign-in";
import { createSignInsTable } from "../../talos-server/src/sign-ins-table";
import { createBoardsTable } from "../../talos-server/src/boards-table";
import { createMachinesTable } from "../../talos-server/src/machines-table";
import { addTask, applyOutcome, claim, countTry, createBoard, signal, suggest, type Board, type Change, type NewTask, type Outcome } from "../../talos-server/src/talos-board";
import { readWorkflowYaml } from "../../talos-server/src/workflow-yaml";

export const SERVER = "http://localhost:7370";
const SOCKET_SERVER = "ws://localhost:7370";
const SESSION_SECRET = "screenshots-only-not-a-real-secret-0000";
export const DESKTOP = { width: 1280, height: 720 };
export const PHONE = { width: 390, height: 844 };

// A session only counts while its sign-in is in the database, so the made-up
// admin gets a sign-in there first (in the throwaway server's emulator).
const ADMIN = { personId: "joe", signInId: "github-id:34290408", displayName: "joeboylson" };
await createSignInsTable(createDocumentClient(true), "talos-sign-ins").saveSignIn({ ...ADMIN, linkedAtMs: Date.now() });
export const adminSession = createSessionToken(ADMIN, { expiresAtMs: Date.now() + 600_000, signOutCount: 0 }, SESSION_SECRET);
const pageHeaders = { Cookie: `talos_session=${adminSession}`, Origin: SERVER, "Content-Type": "application/json" };

export const postJson = async (path: string, body: unknown, headers: Record<string, string> = { "Content-Type": "application/json" }) =>
  (await fetch(SERVER + path, { method: "POST", headers, body: JSON.stringify(body) })).json() as Promise<any>;

// Pairs a made-up machine for the admin, the way a real one pairs (with the
// machine's confirmation step skipped: it collects its key straight away).
export const pairMachine = async (machineName: string): Promise<string> => {
  const { pairingId, userCode } = await postJson("/api/pair/start", { machineName });
  await postJson("/api/pair/approve", { userCode }, pageHeaders);
  return (await postJson("/api/pair/collect", { pairingId })).machineKey;
};

type MadeUpSession = {
  sessionId: string;
  name: string;
  folderName: string;
  path: string;
  state: string;
  asks: Record<string, { state: string; atMs: number; latest?: Record<string, unknown> }>;
  openOutputs: { id: string; kind: string; fields: Record<string, unknown>; atMs: number }[];
  link?: string;
  isSelfStarted?: true;
  waitingMessages?: { id: string; text: string }[];
  context?: ContextUse;
  handoff?: HandoffStage;
  handoffSettings?: HandoffSettings;
  loop?: LoopShown;
  isTurnOver?: boolean;
  permissionAsks?: PermissionAsk[];
  latestOutputs?: Record<string, LatestOutput>;
  replyLevel?: number;
  account?: string;
  manager?: string;
};
// A machine's Claude accounts: one in use and held, one with a read problem, one
// whose login was refused. Fixed times, so every screenshot shows the same.
const RESET_MS = new Date("2026-11-30T14:00").getTime();
export const MADE_UP_ACCOUNTS: AccountsShown = {
  accounts: [
    {
      name: "personal",
      limits: [
        { name: "five-hour", percent: 82, resetsAtMs: RESET_MS },
        { name: "weekly", percent: 41, resetsAtMs: RESET_MS + 4 * 24 * 60 * 60 * 1000 },
      ],
      readAtMs: RESET_MS,
    },
    {
      name: "work",
      limits: [
        { name: "five-hour", percent: 12, resetsAtMs: RESET_MS + 2 * 60 * 60 * 1000 },
        { name: "weekly", percent: 67, resetsAtMs: RESET_MS + 2 * 24 * 60 * 60 * 1000 },
      ],
      readAtMs: RESET_MS,
      problem: "usage timed out",
    },
    { name: "spare", limits: [], readAtMs: null, isRefused: true },
  ],
  current: "personal",
  reason: "held",
  rules: { order: ["personal", "work", "spare"], moveAt: { "five-hour": 90, weekly: 95 }, isNotifyOnly: false, isMovingBack: true },
};

type MadeUpEntries = { sessionId: string; entries: unknown[] };

// What a made-up machine does with a list or a start: its answer, sent under
// the request's id, or null for none.
export type MadeUpRequest = Extract<ServerToMachine, { type: "list-subfolders" | "start-session" }>;
const COMMANDS = ["send-waiting-now", "hand-off-session", "set-handoff-settings", "save-loop", "stop-loop", "read-image", "answer-questions", "set-reply-level", "ask-for-output", "stop-session", "rename-session", "answer-permission"] as const;
export type MadeUpCommand = Extract<ServerToMachine, { type: (typeof COMMANDS)[number] }>;
export type MadeUpAnswer = (request: MadeUpRequest, socket: WebSocket) => object | null | Promise<object | null>;

// Connects like talos: reports its folders and sessions, sends session
// entries, and answers pings.
export const connectMachine = (
  machineKey: string,
  folders: { folderName: string; path: string }[],
  sessions: MadeUpSession[] = [],
  sessionEntries: MadeUpEntries[] = [],
  answer: MadeUpAnswer = () => null,
  onCommand: (command: MadeUpCommand) => void = () => {},
  recentFolders: RecentFolder[] = [],
) =>
  new Promise<WebSocket>((resolve, reject) => {
    const socket = new WebSocket(`${SOCKET_SERVER}/api/sockets/machine`, {
      headers: { Authorization: `Bearer ${machineKey}` },
    } as any);
    socket.onmessage = async (event) => {
      const message = JSON.parse(String(event.data));
      if (message.type === "ping") socket.send(JSON.stringify({ type: "pong", id: message.id }));
      if (COMMANDS.includes(message.type)) onCommand(message);
      if (message.type !== "list-subfolders" && message.type !== "start-session") return;
      const answered = await answer(message, socket);
      if (answered && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ ...answered, requestId: message.requestId }));
    };
    socket.onopen = () => {
      socket.send(JSON.stringify({ type: "folders", folders, recentFolders }));
      socket.send(JSON.stringify({ type: "sessions", sessions }));
      sessionEntries.forEach(({ sessionId, entries }) =>
        socket.send(JSON.stringify({ type: "session-entries", sessionId, entries })),
      );
      resolve(socket);
    };
    // Refused or dropped before it opened: fail the run instead of waiting forever.
    // (Once it's open, rejecting does nothing.)
    socket.onerror = () => reject(new Error("the made-up machine couldn't connect"));
    socket.onclose = ({ code }) => reject(new Error(`the made-up machine's connection closed before it opened (${code})`));
  });

// Email triage (docs/LOOP_PLAN.md, phase 6), the first non-code workflow: sort, draft, a person's ticks,
// Joe's go-ahead, then a command sends it.
const MADE_UP_WORKFLOW = `
steps:
  sort:
    worker: read
    instructions: Sort the email.
    next: [draft, done]
  draft:
    worker: edit
    instructions: Draft a reply.
    next: [check, sort]
  check:
    worker: read
    ticks: true
    next: [approve, draft]
  approve:
    wait: go-ahead
    next: [send]
  send:
    run: send-reply
    next: [done]
`;

// Fixed times, so every screenshot shows the same history.
const BOARD_START_MS = new Date("2026-12-10T09:00").getTime();
const boardAt = (minutes: number) => new Date(BOARD_START_MS + minutes * 60_000).toISOString();
const FAR_FUTURE = "2099-01-01T00:00:00.000Z";
// The made-up running manager's session, on atlas.
export const MANAGER_SESSION_ID = "triage-manager";

const changed = (change: Change): Board => {
  if ("refused" in change) throw new Error(`the made-up board was refused: ${change.refused.reason}`);
  return change.board;
};
const moved = (board: Board, taskId: string, ...moves: (Pick<Outcome, "move"> & Partial<Outcome>)[]): Board =>
  moves.reduce((now, outcome, index) => changed(applyOutcome(now, taskId, { proof: {}, by: "worker", atIso: boardAt(10 + index * 7), ...outcome })), board);

// Saved straight into the throwaway server's table, as the server keeps it:
// tasks waiting, held, claimed by atlas and by a manager, a question that
// blocks shipping, a suggestion and two managers. A new name each time gives
// a check a board of its own.
export const addMadeUpBoard = async (boardName: string): Promise<void> => {
  const client = createDocumentClient(true);
  const atlas = (await createMachinesTable(client, "talos-machines").listOwnMachines(ADMIN.personId)).find((machine) => machine.machineName === "atlas");
  const workflow = readWorkflowYaml(MADE_UP_WORKFLOW);
  if ("problems" in workflow) throw new Error(workflow.problems.join("; "));
  const tasks: NewTask[] = [
    { id: "T1", title: "Acme's order is late", type: "email" },
    { id: "T2", title: "Refund for Jo's broken kettle", type: "email" },
    { id: "T3", title: "Newsletter bounced for 40 people", type: "email" },
    { id: "T4", title: "Onboard Northwind", type: "project" },
    { id: "T5", title: "Welcome email for Northwind", type: "email", parent: "T4" },
    { id: "T6", title: "Set up Northwind's account", type: "task", parent: "T4" },
    { id: "T7", title: "Invoice question from Globex", type: "email", requirements: [{ id: "R1", text: "The prices match Globex's contract", owner: "person" }, { id: "R2", text: "The reply names the invoice number", owner: "worker" }] },
    { id: "T8", title: "Thank-you note to Initech", type: "email" },
  ];
  const added = tasks.reduce((board, task, index) => changed(addTask(board, { ...task, atIso: boardAt(index) })), createBoard(workflow));
  const steps = [
    (board: Board) => moved(board, "T1", { move: "draft", note: "a complaint about a late order" }),
    (board: Board) => changed(claim(board, "T1", atlas?.machineId ?? "atlas", FAR_FUTURE)),
    (board: Board) =>
      moved(
        board,
        "T2",
        { move: "draft", note: "a refund request" },
        { move: "check", note: "drafted a full refund", followups: [{ title: "Ask the kettle's maker about the fault", details: "three returns this month" }] },
        { move: "draft", note: "the reply promised a date we can't keep" },
        { move: "check", note: "dropped the date" },
        { move: "approve", note: "checked" },
      ),
    (board: Board) => moved(board, "T3", { move: "draft" }, { move: "check" }, { move: "approve" }),
    (board: Board) => changed(signal(board, "T3", "go-ahead", { by: ADMIN.displayName, atIso: boardAt(60) })),
    (board: Board) => moved(board, "T3", { move: "send", note: "go-ahead arrived" }),
    (board: Board) => changed(countTry(board, "T3", "send", false, "send-reply failed: the mailbox is full")),
    (board: Board) => changed(countTry(board, "T3", "send", false, "send-reply failed: the mailbox is full")),
    (board: Board) => moved(board, "T5", { move: "draft" }),
    (board: Board) => changed(claim(board, "T5", "manager:triage", FAR_FUTURE)),
    (board: Board) => moved(board, "T7", { move: "draft" }, { move: "check", ticks: { R2: "INV-2291 named" } }),
    (board: Board) => moved(board, "T8", { move: "done", note: "nothing to reply to" }),
    (board: Board) =>
      changed(
        suggest(board, {
          step: "draft",
          problem: "Drafts promise delivery dates",
          evidence: ["T2 sent back: promised a date we can't keep", "T9 sent back: promised Friday"],
          change: "Never promise a date; say when we'll write again instead.",
          why: "Two of the last five drafts were sent back for a date",
          by: "manager:triage",
          atIso: boardAt(90),
        }),
      ),
  ];
  const board = steps.reduce((now, step) => step(now), added);
  const questions: BoardQuestion[] = [
    { id: "q1", task: "T2", step: "check", from: "manager:triage", text: "Jo's kettle is past its warranty by a week. Refund in full anyway?", blocksShipping: true, atIso: boardAt(40) },
    { id: "q2", task: "T1", step: "draft", from: "manager:triage", text: "Copy Acme's account manager on the reply?", blocksShipping: false, atIso: boardAt(45) },
  ];
  const managers = [
    { name: "triage", scope: { steps: ["sort", "draft"] }, workers: true, except: [], limits: { steps: 60, hours: 4, usage: 40 }, tokenHash: "made-up", sessionId: MANAGER_SESSION_ID, startedAtIso: new Date(Date.now() - 90 * 60_000).toISOString(), stepsDone: 12, refusals: 0 },
    { name: "review", scope: { tasks: ["T4"], children: true }, workers: false, except: ["check"], limits: { steps: 20 }, stepsDone: 0, refusals: 0 },
  ];
  await createBoardsTable(client, "talos-boards").addBoard({
    boardId: crypto.randomUUID(),
    boardName,
    ownerPersonId: ADMIN.personId,
    version: 1,
    boardJson: JSON.stringify(board),
    createdAtMs: BOARD_START_MS,
    managersJson: JSON.stringify(managers),
    questionsJson: JSON.stringify(questions),
  });
};
