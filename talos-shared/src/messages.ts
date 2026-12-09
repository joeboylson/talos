import type { AccountsShown } from "./accounts";
import type { FolderPlace, ListingProblem, StartProblem } from "./folder-place";
import type { HandoffSettings } from "./handoff";
import { parseJsonOrNull } from "./json";
import type { LoopChange } from "./loops";
import type { QuestionAnswer } from "./questions";
import type { SentImage, SessionEntry, SessionSummary } from "./sessions";

// A folder a machine allows sessions in. The name is its identifier part
// (talos:machines:work-mac:folders:<folderName>).
// allowsFiles: its file access is on, so a loop set on the page can use a file
// in it. Only talos on that machine can turn it on; missing means off.
export type Folder = { folderName: string; path: string; allowsFiles?: true };

// A folder or subfolder a session started in, and when the latest one did.
export type RecentFolder = { path: string; startedAtMs: number };

// machine-name: the owner renamed this machine on the page.
// rename-folder: the owner renamed one of its folders; the machine keeps its
// folders, so it makes the change and sends its new list.
// start-, send-to-, interrupt- and stop-session: the owner, from the page.
// interrupt-session stops a session's running turn; the session goes on.
// send-waiting-now stops it too, to send one of its waiting messages next.
// hand-off-session and set-handoff-settings: see handoff.ts. The settings are
// the whole machine's.
// save-loop starts, edits or restarts a session's loop (see loops.ts), and
// stop-loop ends it; the session goes on.
// answer-permission answers a permission prompt showing in its terminal.
// answer-questions answers Claude's own questions, one answer for each.
// set-reply-level sets how long a session's replies may be (see reply-length.ts).
// requestId: names the page's request a command came from, so what didn't
// happen is shown on that page only. The server makes its own for the machine.
type Request = { requestId?: string };
// Lists and starts always have one: their answers go only to the page that
// asked, and one nobody is waiting for is dropped.
type Answered = { requestId: string };

// list-subfolders: one level of a place's folders. search: text to find in
// their names. after: the last name already shown, for the next part. isAhead:
// the page loading ahead, which waits for anything someone clicked.
type SubfoldersQuery = { place: FolderPlace; search?: string; after?: string; isAhead?: true };
type SubfoldersAnswer = { names: string[]; hasMore: boolean } | { problem: ListingProblem };
// Never kept or sent again after a reconnect, so folder names are never stored.
export type PlaceAnswer =
  | ({ type: "subfolders" } & SubfoldersAnswer & Answered)
  | ({ type: "session-started"; sessionId: string } & Answered)
  | ({ type: "start-failed"; problem: StartProblem } & Answered);

// read-image: an image a session showed, from the copy its machine keeps. Its
// answer goes only to the page that asked, and the server never keeps it.
export type ImageAnswer = { type: "image" } & ({ image: SentImage } | { problem: string }) & Answered;

export type ServerToMachine =
  | { type: "ping"; id: string }
  | { type: "machine-name"; machineName: string }
  | { type: "rename-folder"; folderName: string; newFolderName: string }
  | ({ type: "list-subfolders" } & SubfoldersQuery & Answered)
  | ({ type: "start-session"; place: FolderPlace; sessionId: string; name: string } & Answered)
  | ({ type: "read-image"; sessionId: string; imageId: string } & Answered)
  | ({ type: "send-to-session"; sessionId: string; text: string; images: SentImage[] } & Request)
  | ({ type: "ask-for-output"; sessionId: string; kind: string } & Request)
  | ({ type: "answer-output"; sessionId: string; outputId: string; choice: number } & Request)
  | ({ type: "answer-permission"; sessionId: string; toolUseId: string; isAllowed: boolean } & Request)
  | ({ type: "answer-questions"; sessionId: string; toolUseId: string; answers: QuestionAnswer[] } & Request)
  | ({ type: "set-reply-level"; sessionId: string; level: number } & Request)
  | ({ type: "interrupt-session"; sessionId: string } & Request)
  | ({ type: "send-waiting-now"; sessionId: string; messageId: string } & Request)
  | ({ type: "hand-off-session"; sessionId: string } & Request)
  | ({ type: "set-handoff-settings"; settings: HandoffSettings } & Request)
  | ({ type: "save-loop"; sessionId: string; change: LoopChange } & Request)
  | ({ type: "stop-loop"; sessionId: string } & Request)
  | ({ type: "stop-session"; sessionId: string } & Request)
  | ({ type: "rename-session"; sessionId: string; name: string } & Request);

// error: something the owner asked for didn't happen, like an answer to a
// question that has closed. The server shows it on the owner's pages.
// message-returned: a message that waited for its turn and won't go in (an
// interrupt, Esc in its terminal), back to the page that sent it.
export type MachineToServer =
  | { type: "pong"; id: string }
  | ({ type: "error"; message: string } & Request)
  | ({ type: "message-returned"; sessionId: string; text: string } & Request)
  | PlaceAnswer
  | ImageAnswer
  | { type: "folders"; folders: Folder[]; recentFolders: RecentFolder[] }
  | { type: "sessions"; sessions: SessionSummary[] }
  | { type: "accounts"; accounts: AccountsShown }
  | { type: "session-entries"; sessionId: string; entries: SessionEntry[] };

export type CurrentUserResponse = { displayName: string; isAdmin: boolean };
export type Settings = { allowNewPeople: boolean };
export type RenameRequest = { name: string };
export type MachineCheckResponse = { machineName: string };

// folders, recentFolders and sessions are what the machine last reported, kept
// while it's offline; null when it hasn't reported since the server started.
// areFoldersReady: it has reported its folders on the connection it has now, so
// they can be listed.
export type MachineSummary = {
  machineId: string;
  machineName: string;
  isConnected: boolean;
  areFoldersReady: boolean;
  folders: Folder[] | null;
  recentFolders: RecentFolder[] | null;
  sessions: SessionSummary[] | null;
  // Null until the machine reports them, and for a machine with none saved.
  accounts: AccountsShown | null;
};

// Without a machineId, a ping goes to all of the person's connected machines.
// A new session's name is optional: it's named after the folder it starts in.
export type PageToServer =
  | { type: "ping"; machineId?: string }
  | ({ type: "list-subfolders"; machineId: string } & SubfoldersQuery & Answered)
  | ({ type: "start-session"; machineId: string; place: FolderPlace; name?: string } & Answered)
  | ({ type: "read-image"; machineId: string; sessionId: string; imageId: string } & Answered)
  | ({ type: "send-to-session"; machineId: string; sessionId: string; text: string; images?: SentImage[] } & Request)
  | ({ type: "ask-for-output"; machineId: string; sessionId: string; kind: string } & Request)
  | ({ type: "answer-output"; machineId: string; sessionId: string; outputId: string; choice: number } & Request)
  | ({ type: "answer-permission"; machineId: string; sessionId: string; toolUseId: string; isAllowed: boolean } & Request)
  | ({ type: "answer-questions"; machineId: string; sessionId: string; toolUseId: string; answers: QuestionAnswer[] } & Request)
  | ({ type: "set-reply-level"; machineId: string; sessionId: string; level: number } & Request)
  | ({ type: "interrupt-session"; machineId: string; sessionId: string } & Request)
  | ({ type: "send-waiting-now"; machineId: string; sessionId: string; messageId: string } & Request)
  | ({ type: "hand-off-session"; machineId: string; sessionId: string } & Request)
  | ({ type: "set-handoff-settings"; machineId: string; settings: HandoffSettings } & Request)
  | ({ type: "save-loop"; machineId: string; sessionId: string; change: LoopChange } & Request)
  | ({ type: "stop-loop"; machineId: string; sessionId: string } & Request)
  | ({ type: "stop-session"; machineId: string; sessionId: string } & Request)
  | ({ type: "rename-session"; machineId: string; sessionId: string; name: string } & Request);

export type ServerToPage =
  | PlaceAnswer
  | ImageAnswer
  | { type: "machines"; machines: MachineSummary[] }
  | { type: "pong"; machineId: string; machineName: string; roundTripMs: number }
  | { type: "session-entries"; machineId: string; sessionId: string; entries: SessionEntry[] }
  | ({ type: "message-returned"; machineId: string; sessionId: string; text: string } & Request)
  | ({ type: "error"; message: string } & Request);

export type Message = ServerToMachine | MachineToServer | PageToServer | ServerToPage;

export const encode = <T extends Message>(message: T): string => JSON.stringify(message);

// Returns null for anything that isn't a JSON object with a string `type`;
// callers check `type` before trusting the rest.
export const decode = <T extends Message>(rawMessage: string | Buffer | ArrayBuffer): T | null => {
  const text = typeof rawMessage === "string" ? rawMessage : new TextDecoder().decode(rawMessage);
  const parsed: unknown = parseJsonOrNull(text);
  const isObject = typeof parsed === "object" && parsed !== null;
  const hasStringType = isObject && "type" in parsed && typeof parsed.type === "string";
  // The cast is the one unchecked step: fields beyond `type` are trusted.
  return hasStringType ? (parsed as T) : null;
};
