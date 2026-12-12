// The subfolder lists this page has: the open folder's, ones opened before, and
// one layer loaded ahead. They're only in memory, so a reload clears them. A
// remembered list shows at once and is updated in the background. It never
// allows anything: every start is checked on the machine.
import { LIMITS, type FolderPlace, type ListingProblem, type MachineSummary, type PlaceAnswer } from "talos-shared";
import { MAX_AHEAD_AT_ONCE, MAX_AHEAD_PLACES, MAX_REMEMBERED_LISTS, RETRY_BUSY_MS, RETRY_NOT_READY_MS } from "@/constants";

export type PlaceTarget = { machineId: string; place: FolderPlace };
// search: "" for the whole list. after: the last name shown, for the next part.
// isFresh: ⟳, which starts again from the top; other asks keep what "Show more" added.
export type ListAsk = { target: PlaceTarget; search: string; after?: string; isAhead: boolean; isFresh?: true };
export type ListTrouble = ListingProblem | "no-answer";
type FolderList = { target: PlaceTarget; names: string[] | null; hasMore: boolean; problem: ListTrouble | null };
// requestId is the same across its retries. retryFor: why it's waiting to be
// sent again, or null while it's out.
export type ListRequest = ListAsk & { requestId: string; retryFor: "busy" | "not-ready" | "offline" | null; hasRetriedBusy: boolean };
export type FolderLists = {
  lists: Record<string, FolderList>;
  // One per list, so a newer ask replaces the older, whose answer is then ignored.
  requests: Record<string, ListRequest>;
  // Loading these ahead failed; opening one asks for it properly.
  skippedAhead: readonly string[];
};
export const NO_FOLDER_LISTS: FolderLists = { lists: {}, requests: {}, skippedAhead: [] };

// By machine, full folder path and subfolders: never by the folder's name,
// which can move to another folder.
export const placeKey = ({ machineId, place }: PlaceTarget): string => JSON.stringify([machineId, place.folderPath, ...place.subfolderPath]);
export const listKey = (target: PlaceTarget, search: string): string => `${search ? "search" : "list"}:${search}:${placeKey(target)}`;

export const childOf = ({ machineId, place }: PlaceTarget, name: string): PlaceTarget => ({
  machineId,
  place: { ...place, subfolderPath: [...place.subfolderPath, name] },
});

const without = <Value>(record: Record<string, Value>, key: string): Record<string, Value> => {
  const { [key]: _gone, ...rest } = record;
  return rest;
};

export const beginAsk = (state: FolderLists, ask: ListAsk, requestId: string): FolderLists => {
  const key = listKey(ask.target, ask.search);
  // Loading ahead never takes the place of a real ask, and an update in the
  // background never takes the place of "Show more".
  const current = state.requests[key];
  const isUpdate = ask.after === undefined && !ask.isFresh;
  if (current && (ask.isAhead || (isUpdate && current.after !== undefined))) return state;
  return {
    ...state,
    requests: { ...state.requests, [key]: { ...ask, requestId, retryFor: null, hasRetriedBusy: false } },
    skippedAhead: ask.isAhead ? state.skippedAhead : state.skippedAhead.filter((skipped) => skipped !== key),
  };
};

export const retryAsk = (state: FolderLists, key: string, requestId: string): FolderLists => {
  const request = state.requests[key];
  return request?.requestId === requestId ? { ...state, requests: { ...state.requests, [key]: { ...request, retryFor: null } } } : state;
};

// The newest goes last, so the oldest is forgotten first.
const remember = (lists: Record<string, FolderList>, key: string, list: FolderList): Record<string, FolderList> =>
  Object.fromEntries([...Object.entries(without(lists, key)), [key, list] as const].slice(-MAX_REMEMBERED_LISTS));

// These mean the old list is wrong; any other problem may pass, so it's kept.
const ENDS_LIST: readonly ListTrouble[] = ["missing", "invalid", "not-allowed", "unreadable"];

const endWithProblem = (state: FolderLists, key: string, request: ListRequest, problem: ListTrouble): FolderLists => {
  const requests = without(state.requests, key);
  if (request.isAhead) return { ...state, requests, skippedAhead: [...state.skippedAhead, key] };
  const place = placeKey(request.target);
  const isOver = ENDS_LIST.includes(problem);
  const ended = { target: request.target, names: null, hasMore: false };
  // All the place's lists, searches too: one just dropped would look like it's loading.
  const lists = isOver
    ? Object.fromEntries(Object.entries(state.lists).map(([listed, list]) => [listed, placeKey(list.target) === place ? { ...ended, problem } : list]))
    : state.lists;
  return { ...state, requests, lists: remember(lists, key, { ...(lists[key] ?? ended), problem }) };
};

// The next part goes after what's shown. An update replaces the first part, and
// keeps what "Show more" added after it if the two still meet.
// shortcut: changes in the kept part don't show until ⟳; ask for every part again if that's ever confusing.
type NamesShown = { names: string[]; hasMore: boolean };
const joinNames = ({ after, isFresh }: ListRequest, answer: NamesShown, list: FolderList | undefined): NamesShown => {
  const shown = list?.names ?? [];
  if (after !== undefined) return { names: [...shown, ...answer.names], hasMore: answer.hasMore };
  const meetsAt = isFresh || !answer.hasMore ? -1 : shown.lastIndexOf(answer.names.at(-1) ?? "");
  const kept = meetsAt === -1 ? [] : shown.slice(meetsAt + 1);
  return kept.length > 0 ? { names: [...answer.names, ...kept], hasMore: list?.hasMore ?? false } : { names: answer.names, hasMore: answer.hasMore };
};

export const applyListAnswer = (state: FolderLists, answer: Extract<PlaceAnswer, { type: "subfolders" }>): FolderLists => {
  const [key, request] = Object.entries(state.requests).find(([, { requestId, retryFor }]) => requestId === answer.requestId && retryFor === null) ?? [];
  if (!key || !request) return state;
  if ("problem" in answer) {
    const { problem } = answer;
    const canRetry = !request.isAhead && (problem === "not-ready" || problem === "offline" || (problem === "busy" && !request.hasRetriedBusy));
    if (!canRetry) return endWithProblem(state, key, request, problem);
    const waiting = { ...request, retryFor: problem, hasRetriedBusy: request.hasRetriedBusy || problem === "busy" };
    return { ...state, requests: { ...state.requests, [key]: waiting } };
  }
  return {
    ...state,
    requests: without(state.requests, key),
    lists: remember(state.lists, key, { target: request.target, ...joinNames(request, answer, state.lists[key]), problem: null }),
  };
};

export const retryWaitMs = ({ retryFor }: ListRequest): number => (retryFor === "busy" ? RETRY_BUSY_MS : RETRY_NOT_READY_MS);

// Out of time, retries included.
export const giveUpAsk = (state: FolderLists, key: string, requestId: string): FolderLists => {
  const request = state.requests[key];
  return request?.requestId === requestId ? endWithProblem(state, key, request, request.retryFor ?? "no-answer") : state;
};

// A dropped connection loses its answers. What's shown asks again once it's back.
export const dropRequests = (state: FolderLists): FolderLists => ({ ...state, requests: {}, skippedAhead: [] });

// A folder that's removed, or whose path changed, takes its lists and requests
// with it. A machine whose folders aren't known keeps its own. One that's offline
// has lost its answers, so its requests go, and what's open asks once it's back.
export const pruneLists = (state: FolderLists, machines: readonly MachineSummary[]): FolderLists => {
  const isThere = ({ target: { machineId, place } }: { target: PlaceTarget }): boolean => {
    const machine = machines.find((candidate) => candidate.machineId === machineId);
    return machine !== undefined && (machine.folders === null || machine.folders.some(({ path }) => path === place.folderPath));
  };
  // The same record if nothing goes: a new one for every report would start
  // the retries' waits again each time.
  const keepThere = <Value extends { target: PlaceTarget }>(record: Record<string, Value>) =>
    Object.values(record).every(isThere) ? record : Object.fromEntries(Object.entries(record).filter(([, value]) => isThere(value)));
  const isOnline = ({ target }: ListRequest) => machines.some(({ machineId, isConnected }) => machineId === target.machineId && isConnected);
  const requests = keepThere(state.requests);
  const isAllOnline = Object.values(requests).every(isOnline);
  return {
    ...state,
    lists: keepThere(state.lists),
    requests: isAllOnline ? requests : Object.fromEntries(Object.entries(requests).filter(([, request]) => isOnline(request))),
  };
};

// What to load ahead next, of the places on screen: the first few, a couple at
// a time, and never while something someone asked for is still loading.
export const nextAhead = (state: FolderLists, targets: readonly PlaceTarget[]): PlaceTarget[] => {
  const requests = Object.values(state.requests);
  if (requests.some(({ isAhead }) => !isAhead)) return [];
  const isNeeded = (target: PlaceTarget) => {
    const key = listKey(target, "");
    return !state.lists[key] && !state.requests[key] && !state.skippedAhead.includes(key);
  };
  return targets.slice(0, MAX_AHEAD_PLACES).filter(isNeeded).slice(0, Math.max(0, MAX_AHEAD_AT_ONCE - requests.length));
};

// Longer than one part. Still true once "Show more" has brought them all, so the search box stays.
export const isLongList = (list: FolderList | undefined): boolean =>
  list !== undefined && (list.hasMore || (list.names?.length ?? 0) > LIMITS.maxSubfoldersListed);

// What an address means right now.
export type FolderAddress = { machineName: string; folderName: string; subfolderPath: string[] };
// offline: its machine is, and hasn't said what its folders are.
type FoundPlace = "loading" | "offline" | "none" | { machine: MachineSummary; target: PlaceTarget };
export const findPlaceAt = (machines: readonly MachineSummary[] | null, address: FolderAddress | null): FoundPlace => {
  if (!address) return "none";
  if (!machines) return "loading";
  const machine = machines.find(({ machineName }) => machineName === address.machineName);
  if (!machine) return "none";
  if (!machine.folders) return machine.isConnected ? "loading" : "offline";
  const folder = machine.folders.find(({ folderName }) => folderName === address.folderName);
  if (!folder) return "none";
  const place = { folderName: folder.folderName, folderPath: folder.path, subfolderPath: address.subfolderPath };
  return { machine, target: { machineId: machine.machineId, place } };
};

const PROBLEM_TEXT: Record<ListTrouble, string> = {
  offline: "Offline",
  "not-ready": "Not ready",
  "not-allowed": "Not allowed",
  missing: "No such folder",
  invalid: "No such folder",
  unreadable: "Can't open folder",
  slow: "Disk not answering",
  busy: "Busy",
  failed: "Couldn't list",
  "no-answer": "No answer",
};
const STOPS_STARTS: readonly ListTrouble[] = ["offline", "not-ready", "missing", "invalid", "not-allowed"];

type ListView = {
  // null: nothing to show yet (placeholders, unless there's a problem).
  names: string[] | null;
  isLoading: boolean;
  isDimmed: boolean;
  // Said as an alert if it's a problem, else quietly.
  message: string | null;
  isProblem: boolean;
  hasMore: boolean;
  canStart: boolean;
  canRefresh: boolean;
};

type ListViewInput = { list?: FolderList; request?: ListRequest; isSearch: boolean; isPageConnected: boolean; isMachineConnected: boolean };
export const viewList = ({ list, request, isSearch, isPageConnected, isMachineConnected }: ListViewInput): ListView => {
  const isOnline = isPageConnected && isMachineConnected;
  const isAsking = request !== undefined && !request.isAhead;
  const names = list?.names ?? null;
  const problem = list?.problem ?? null;
  // Until it's answered, a first ask (or one after a problem with no list) is loading.
  const isLoading = isOnline && names === null && (isAsking || problem === null);
  const shownProblem = isAsking ? null : problem;
  const emptyText = names?.length === 0 && !list?.hasMore ? (isSearch ? "No matches" : "No subfolders") : null;
  const offlineText = !isPageConnected ? "Reconnecting" : !isMachineConnected ? "Offline" : null;
  return {
    names,
    isLoading,
    isDimmed: !isOnline || shownProblem !== null,
    message: offlineText ?? (shownProblem ? PROBLEM_TEXT[shownProblem] : emptyText),
    isProblem: shownProblem !== null && offlineText === null,
    hasMore: list?.hasMore ?? false,
    canStart: isOnline && !(problem && STOPS_STARTS.includes(problem)),
    canRefresh: isOnline && !isAsking,
  };
};
