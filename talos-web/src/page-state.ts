import { LIMITS, matchWaiting, mergeSessionEntries, textAsSaved, type MachineSummary, type SentImage, type ServerToPage, type SessionEntry } from "talos-shared";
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

// A session that's gone takes its entries (and its draft) with it, as on the
// server, so a new one started under its name doesn't sort among the old
// one's. An offline machine's sessions aren't known, so theirs are kept.
export const isStillThere = (machines: readonly MachineSummary[]) => {
  const keys = new Set(machines.flatMap(({ machineId, sessions }) => (sessions ?? []).map(({ sessionId }) => sessionKey(machineId, sessionId))));
  const offline = machines.filter(({ sessions }) => sessions === null).map(({ machineId }) => `${machineId}:`);
  return (key: string) => keys.has(key) || offline.some((prefix) => key.startsWith(prefix));
};
const keptWhere = <Value>(byKey: Record<string, Value>, isKept: (key: string) => boolean): Record<string, Value> =>
  Object.fromEntries(Object.entries(byKey).filter(([key]) => isKept(key)));

// Back for the session's message box, after anything already there.
const withReturned = (state: PageState, key: string, text: string, images: SentImage[]): PageState => {
  const kept = state.returnedBySession[key];
  const returned = {
    text: kept ? `${kept.text}\n\n${text}` : text,
    images: [...(kept?.images ?? []), ...images].slice(0, LIMITS.maxImagesPerMessage),
  };
  return { ...state, returnedBySession: { ...state.returnedBySession, [key]: returned } };
};

// A send that was turned down won't be saved, so its waiting copy goes, and
// what was in it goes back in the box (which cleared when it was sent).
const withoutRefusedPrompt = (state: PageState, requestId: string | undefined): PageState => {
  if (requestId === undefined) return state;
  const refused = Object.entries(state.waitingPromptsBySession)
    .map(([key, prompts]) => ({ key, prompts, prompt: prompts.find((prompt) => prompt.requestId === requestId) }))
    .find(({ prompt }) => prompt !== undefined);
  if (!refused?.prompt) return state;
  const { key, prompts, prompt } = refused;
  const withoutIt = { ...state, waitingPromptsBySession: { ...state.waitingPromptsBySession, [key]: prompts.filter((waiting) => waiting !== prompt) } };
  return withReturned(withoutIt, key, prompt.text, prompt.sentImages ?? []);
};

// A machine the server knows nothing about yet (it restarted, as on each
// deploy) keeps what this page last had for it, instead of its sessions and
// folders vanishing until it reports again. Its accounts too.
const withLastKnown = (incoming: readonly MachineSummary[], known: readonly MachineSummary[] | null): MachineSummary[] =>
  incoming.map((machine) => {
    const last = known?.find(({ machineId }) => machineId === machine.machineId);
    return { ...machine, folders: machine.folders ?? last?.folders ?? null, recentFolders: machine.recentFolders ?? last?.recentFolders ?? null, sessions: machine.sessions ?? last?.sessions ?? null, accounts: machine.accounts ?? last?.accounts ?? null };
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
    const key = sessionKey(message.machineId, message.sessionId);
    const waitingPrompts = state.waitingPromptsBySession[key] ?? [];
    // With no id (the sending page reconnected since), every page gets it: the
    // one waiting on the same text takes it, and the rest leave it alone.
    const returnedText = textAsSaved(message.text);
    const own = message.requestId
      ? waitingPrompts.find(({ requestId }) => requestId === message.requestId)
      : waitingPrompts.find(({ text }) => textAsSaved(text) === returnedText);
    if (!message.requestId && !own) return state;
    const withoutOwn = { ...state, waitingPromptsBySession: { ...state.waitingPromptsBySession, [key]: waitingPrompts.filter((prompt) => prompt !== own) } };
    return withReturned(withoutOwn, key, message.text, own?.sentImages ?? []);
  }
  if (message.type === "pong") {
    return { ...state, roundTripMsByMachineId: { ...state.roundTripMsByMachineId, [message.machineId]: message.roundTripMs } };
  }
  const key = sessionKey(message.machineId, message.sessionId);
  const keptEntries = state.entriesBySession[key] ?? [];
  // Only a prompt new to the page clears a waiting copy: a reconnect sends the
  // old ones again, and an old "yes" mustn't clear a new "yes" still waiting.
  const keptEntryIds = new Set(keptEntries.map(({ entryId }) => entryId));
  const savedPrompts = message.entries.filter((entry) => entry.kind === "prompt").filter(({ entryId }) => !keptEntryIds.has(entryId));
  const waitingPrompts = state.waitingPromptsBySession[key] ?? [];
  return {
    ...state,
    entriesBySession: { ...state.entriesBySession, [key]: mergeSessionEntries(keptEntries, message.entries, LIMITS.maxEntriesKept) },
    waitingPromptsBySession: { ...state.waitingPromptsBySession, [key]: savedPrompts.reduce(removeAnsweredPrompt, waitingPrompts) },
  };
};

// A refusal shows only on the page its request was sent from (sentHere holds
// those requests). Elsewhere it still gives back what it refused, quietly.
export const applyOnPage = (state: PageState, message: Exclude<ServerToPage, { type: "image" }>, sentHere: ReadonlySet<string>): PageState => {
  const next = applyServerMessage(state, message);
  const isElsewhere = message.type === "error" && message.requestId !== undefined && !sentHere.has(message.requestId);
  return isElsewhere ? { ...next, notice: state.notice } : next;
};

// Once the message box has taken it.
export const forgetReturned = (state: PageState, key: string): PageState => {
  const { [key]: _taken, ...rest } = state.returnedBySession;
  return { ...state, returnedBySession: rest };
};

export const addWaitingPrompt = (
  state: PageState,
  machineId: string,
  sessionId: string,
  text: string,
  imagePreviewUrls: string[],
  requestId?: string,
  sentImages: SentImage[] = [],
): PageState => {
  const key = sessionKey(machineId, sessionId);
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

// A send the socket took just before it dropped may never have reached the
// server. So on a drop, every waiting message is marked, to be checked once
// the page is back.
export const markWaitingUnconfirmed = (state: PageState): PageState => ({
  ...state,
  waitingPromptsBySession: Object.fromEntries(
    Object.entries(state.waitingPromptsBySession).map(([key, prompts]) => [key, prompts.map((prompt) => ({ ...prompt, isUnconfirmed: true as const }))]),
  ),
});

// Once the page is back, a marked message that wasn't saved (saving takes it
// off the page) and isn't waiting in its session was lost, so it goes back in
// the box. A session this page can't see any more keeps its marks.
export const returnLostPrompts = (state: PageState): PageState => {
  const sessions = (state.machines ?? []).flatMap(({ machineId, sessions }) =>
    (sessions ?? []).map((session) => ({ key: sessionKey(machineId, session.sessionId), waitingMessages: session.waitingMessages ?? [] })),
  );
  return sessions.reduce((current, { key, waitingMessages }) => {
    const prompts = current.waitingPromptsBySession[key] ?? [];
    if (!prompts.some(({ isUnconfirmed }) => isUnconfirmed)) return current;
    const { ownIds } = matchWaiting(waitingMessages, prompts.map(({ text }) => text));
    const isLost = (index: number) => prompts[index]?.isUnconfirmed === true && ownIds[index] === null;
    const lost = prompts.filter((_, index) => isLost(index));
    const kept = prompts.filter((_, index) => !isLost(index)).map(({ isUnconfirmed: _checked, ...prompt }) => prompt);
    const withoutLost = { ...current, waitingPromptsBySession: { ...current.waitingPromptsBySession, [key]: kept } };
    if (lost.length === 0) return withoutLost;
    return withReturned(withoutLost, key, lost.map(({ text }) => text).join("\n\n"), lost.flatMap(({ sentImages }) => sentImages ?? []));
  }, state);
};
