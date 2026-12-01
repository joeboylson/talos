import { LIMITS, mergeSessionEntries, type MachineSummary, type SentImage, type ServerToPage, type SessionEntry } from "talos-shared";
import { NO_FOLDER_LISTS, applyListAnswer, pruneLists, type FolderLists } from "@/folder-lists";
import { applyStartAnswer, matchStartedRows, type SessionStarts } from "@/session-starts";
import { removeAnsweredPrompt, sessionKey, type WaitingPrompt } from "@/session-rows";

export type ReturnedMessage = { text: string; images: SentImage[] };

export type PageState = {
  machines: MachineSummary[] | null;
  roundTripMsByMachineId: Record<string, number>;
  entriesBySession: Record<string, SessionEntry[]>;
  waitingPromptsBySession: Record<string, WaitingPrompt[]>;
  // Messages that waited and won't go in (after an interrupt),
  // back for the session's message box: their text, and the images this page
  // sent with them.
  returnedBySession: Record<string, ReturnedMessage>;
  folderLists: FolderLists;
  starts: SessionStarts;
  notice: string | null;
};

export const EMPTY_PAGE_STATE: PageState = {
  machines: null,
  roundTripMsByMachineId: {},
  entriesBySession: {},
  waitingPromptsBySession: {},
  returnedBySession: {},
  folderLists: NO_FOLDER_LISTS,
  starts: {},
  notice: null,
};

// A session that's gone takes its entries with it, as on the server, so a new
// one started under its name doesn't sort among the old one's. An offline
// machine's sessions aren't known, so theirs are kept.
const isStillThere = (machines: readonly MachineSummary[]) => {
  const keys = new Set(machines.flatMap(({ machineId, sessions }) => (sessions ?? []).map(({ sessionName }) => sessionKey(machineId, sessionName))));
  const offline = machines.filter(({ sessions }) => sessions === null).map(({ machineId }) => `${machineId}:`);
  return (key: string) => keys.has(key) || offline.some((prefix) => key.startsWith(prefix));
};
const keptWhere = <Value>(byKey: Record<string, Value>, isKept: (key: string) => boolean): Record<string, Value> =>
  Object.fromEntries(Object.entries(byKey).filter(([key]) => isKept(key)));

// A send that was turned down won't be saved, so its waiting copy goes.
const withoutRefusedPrompt = (state: PageState, requestId: string | undefined): PageState =>
  requestId === undefined
    ? state
    : {
        ...state,
        waitingPromptsBySession: Object.fromEntries(
          Object.entries(state.waitingPromptsBySession).map(([key, prompts]) => [key, prompts.filter((prompt) => prompt.requestId !== requestId)]),
        ),
      };

// A machine the server knows nothing about yet (it restarted, as on each
// deploy) keeps what this page last had for it, instead of its sessions and
// folders vanishing until it reports again.
const withLastKnown = (incoming: readonly MachineSummary[], known: readonly MachineSummary[] | null): MachineSummary[] =>
  incoming.map((machine) => {
    const last = known?.find(({ machineId }) => machineId === machine.machineId);
    return { ...machine, folders: machine.folders ?? last?.folders ?? null, recentFolders: machine.recentFolders ?? last?.recentFolders ?? null, sessions: machine.sessions ?? last?.sessions ?? null };
  });

// Images go to whatever is showing them, and are never kept here.
export const applyServerMessage = (state: PageState, message: Exclude<ServerToPage, { type: "image" }>): PageState => {
  if (message.type === "machines") {
    const machines = withLastKnown(message.machines, state.machines);
    const isKept = isStillThere(machines);
    return {
      ...state,
      machines,
      entriesBySession: keptWhere(state.entriesBySession, isKept),
      waitingPromptsBySession: keptWhere(state.waitingPromptsBySession, isKept),
      folderLists: pruneLists(state.folderLists, machines),
      starts: matchStartedRows(state.starts, machines),
    };
  }
  if (message.type === "subfolders") return { ...state, folderLists: applyListAnswer(state.folderLists, message) };
  if (message.type === "session-started" || message.type === "start-failed") {
    return { ...state, starts: applyStartAnswer(state.starts, message, state.machines) };
  }
  if (message.type === "error") return { ...withoutRefusedPrompt(state, message.requestId), notice: message.message };
  if (message.type === "message-returned") {
    const key = sessionKey(message.machineId, message.sessionName);
    const own = message.requestId ? state.waitingPromptsBySession[key]?.find(({ requestId }) => requestId === message.requestId) : undefined;
    const kept = state.returnedBySession[key];
    const returned = {
      text: kept ? `${kept.text}\n\n${message.text}` : message.text,
      images: [...(kept?.images ?? []), ...(own?.sentImages ?? [])].slice(0, LIMITS.maxImagesPerMessage),
    };
    return { ...withoutRefusedPrompt(state, message.requestId), returnedBySession: { ...state.returnedBySession, [key]: returned } };
  }
  if (message.type === "pong") {
    return { ...state, roundTripMsByMachineId: { ...state.roundTripMsByMachineId, [message.machineId]: message.roundTripMs } };
  }
  const key = sessionKey(message.machineId, message.sessionName);
  const savedPrompts = message.entries.filter((entry) => entry.kind === "prompt");
  const keptEntries = state.entriesBySession[key] ?? [];
  const waitingPrompts = state.waitingPromptsBySession[key] ?? [];
  return {
    ...state,
    entriesBySession: { ...state.entriesBySession, [key]: mergeSessionEntries(keptEntries, message.entries, LIMITS.maxEntriesKept) },
    waitingPromptsBySession: { ...state.waitingPromptsBySession, [key]: savedPrompts.reduce(removeAnsweredPrompt, waitingPrompts) },
  };
};

// Once the message box has taken it.
export const forgetReturned = (state: PageState, key: string): PageState => {
  const { [key]: _taken, ...rest } = state.returnedBySession;
  return { ...state, returnedBySession: rest };
};

export const addWaitingPrompt = (
  state: PageState,
  machineId: string,
  sessionName: string,
  text: string,
  imagePreviewUrls: string[],
  requestId?: string,
  sentImages: SentImage[] = [],
): PageState => {
  const key = sessionKey(machineId, sessionName);
  const waitingPrompt = { text: text.trim(), imagePreviewUrls, ...(requestId && { requestId }), ...(sentImages.length > 0 && { sentImages }) };
  const waitingPrompts = [...(state.waitingPromptsBySession[key] ?? []), waitingPrompt];
  return { ...state, waitingPromptsBySession: { ...state.waitingPromptsBySession, [key]: waitingPrompts } };
};

// The image previews a change let go of (their message was saved, or its
// session ended): each holds an image in the browser until it's freed.
const previewUrlsOf = (state: PageState): string[] =>
  Object.values(state.waitingPromptsBySession).flatMap((prompts) => prompts.flatMap(({ imagePreviewUrls }) => imagePreviewUrls));
export const droppedPreviewUrls = (before: PageState, after: PageState): string[] => {
  const kept = new Set(previewUrlsOf(after));
  return previewUrlsOf(before).filter((url) => !kept.has(url));
};
