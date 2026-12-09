// A signed-in admin and made-up machines on the throwaway server, for the
// screenshots and the page tests: no real talos, and no Claude.
import type { AccountsShown, ContextUse, HandoffSettings, HandoffStage, LatestOutput, LoopShown, PermissionAsk, RecentFolder, ServerToMachine } from "../../talos-shared/src";
import { createDocumentClient } from "../../talos-server/src/dynamo";
import { createSessionToken } from "../../talos-server/src/talos-sign-in";
import { createSignInsTable } from "../../talos-server/src/sign-ins-table";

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
