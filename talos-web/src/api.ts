import {
  SERVER_ROUTES,
  type BoardRefusal,
  type BoardSuggestion,
  type BoardSummary,
  type BoardView,
  type CurrentUserResponse,
  type ManagerView,
  type PairApproveResponse,
  type RenameRequest,
  type Settings,
} from "talos-shared";

// What the dialogs show when the request never reached the server.
const NOT_CONNECTED = "Not connected";
// A tick's proof, when a signed-in person ticks on the page: their sign-in is the proof.
const TICKED_ON_PAGE = "ticked on the page";

const sendJson = (url: string, method: string, body: unknown): Promise<Response> =>
  fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

// Null means nobody is signed in; anything else unexpected fails loudly.
export const fetchCurrentUser = async (): Promise<CurrentUserResponse | null> => {
  const response = await fetch(SERVER_ROUTES.currentUser);
  if (response.status === 401) return null;
  if (!response.ok) throw new Error(`couldn't load who's signed in: ${response.status}`);
  return (await response.json()) as CurrentUserResponse;
};

export const signOut = async (): Promise<void> => {
  await fetch(SERVER_ROUTES.signOut, { method: "POST" });
};

// Returns the paired machine's name, or the server's reason it didn't pair.
export const approvePairing = async (userCode: string): Promise<{ machineName: string } | { problem: string }> => {
  const response = await sendJson(SERVER_ROUTES.pairApprove, "POST", { userCode }).catch(() => null);
  if (!response) return { problem: NOT_CONNECTED };
  if (!response.ok) return { problem: await response.text() };
  return (await response.json()) as PairApproveResponse;
};

export const removeMachine = async (machineId: string): Promise<void> => {
  const response = await fetch(`${SERVER_ROUTES.machines}/${encodeURIComponent(machineId)}`, { method: "DELETE" });
  if (!response.ok) throw new Error(`couldn't remove the machine: ${response.status}`);
};

// Both renames return null when done, or the server's reason they didn't happen.
const sendRename = async (url: string, name: string): Promise<string | null> => {
  const response = await sendJson(url, "PATCH", { name } satisfies RenameRequest).catch(() => null);
  if (!response) return NOT_CONNECTED;
  return response.ok ? null : await response.text();
};

export const renameMachine = (machineId: string, name: string): Promise<string | null> =>
  sendRename(`${SERVER_ROUTES.machines}/${encodeURIComponent(machineId)}`, name);

// The machine makes the change and sends its new folder list, so the table
// updates a moment later.
export const renameFolder = (machineId: string, folderName: string, name: string): Promise<string | null> =>
  sendRename(`${SERVER_ROUTES.machines}/${encodeURIComponent(machineId)}/folders/${encodeURIComponent(folderName)}`, name);

export const fetchSettings = async (): Promise<Settings> => {
  const response = await fetch(SERVER_ROUTES.settings);
  if (!response.ok) throw new Error(`couldn't load settings: ${response.status}`);
  return (await response.json()) as Settings;
};

export const saveSettings = async (settings: Settings): Promise<Settings> => {
  const response = await sendJson(SERVER_ROUTES.settings, "PUT", settings);
  if (!response.ok) throw new Error(`couldn't save settings: ${response.status}`);
  return (await response.json()) as Settings;
};

// Board routes (docs/LOOP_PLAN.md, phase 6).

const boardPath = (boardName: string): string => `${SERVER_ROUTES.boards}/${encodeURIComponent(boardName)}`;
const taskPath = (boardName: string, taskId: string): string => `${boardPath(boardName)}/tasks/${encodeURIComponent(taskId)}`;

const fetchJson = async <T>(url: string, what: string): Promise<T> => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`couldn't load ${what}: ${response.status}`);
  return (await response.json()) as T;
};

export const fetchBoards = (): Promise<BoardSummary[]> => fetchJson(SERVER_ROUTES.boards, "the boards");
// Null: there's no such board (or it isn't this person's).
export const fetchBoard = async (boardName: string): Promise<BoardView | null> => {
  const response = await fetch(boardPath(boardName));
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`couldn't load the board: ${response.status}`);
  return (await response.json()) as BoardView;
};
export const fetchManagers = (): Promise<ManagerView[]> => fetchJson(SERVER_ROUTES.managers, "the managers");

// Each change returns null when done, or why it wasn't: the board's own
// reason when it refused.
const sendBoardChange = async (url: string, body: unknown = {}): Promise<string | null> => {
  const response = await sendJson(url, "POST", body).catch(() => null);
  if (!response) return NOT_CONNECTED;
  if (response.ok) return null;
  const text = await response.text();
  try {
    return (JSON.parse(text) as BoardRefusal).reason ?? text;
  } catch {
    return text;
  }
};

export const signalTask = (boardName: string, taskId: string, name: string) => sendBoardChange(`${taskPath(boardName, taskId)}/signal`, { name });
export const releaseTask = (boardName: string, taskId: string, why: string) => sendBoardChange(`${taskPath(boardName, taskId)}/release`, { why });
export const tickRequirement = (boardName: string, taskId: string, requirementId: string) =>
  sendBoardChange(`${taskPath(boardName, taskId)}/tick`, { ticks: { [requirementId]: TICKED_ON_PAGE } });
export const answerBoardQuestion = (boardName: string, questionId: string, answer: string) =>
  sendBoardChange(`${boardPath(boardName)}/questions/${encodeURIComponent(questionId)}/answer`, { answer });
// The suggestion as it was shown: the server refuses when the waiting one is
// another, so nobody decides on one they never saw.
type ShownSuggestion = Pick<BoardSuggestion, "atIso" | "change">;
export const acceptSuggestion = (boardName: string, { atIso, change }: ShownSuggestion) => sendBoardChange(`${boardPath(boardName)}/suggestion/accept`, { atIso, change });
export const rejectSuggestion = (boardName: string, { atIso, change }: ShownSuggestion, why: string) =>
  sendBoardChange(`${boardPath(boardName)}/suggestion/reject`, { atIso, change, why });
export const stopManager = (name: string) => sendBoardChange(`${SERVER_ROUTES.managers}/${encodeURIComponent(name)}/stop`);
