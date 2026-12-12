import { describe, expect, test } from "bun:test";
import { LIMITS, type MachineSummary } from "talos-shared";
import { MAX_AHEAD_AT_ONCE, MAX_AHEAD_PLACES, MAX_REMEMBERED_LISTS, RETRY_BUSY_MS, RETRY_NOT_READY_MS } from "../../constants";
import {
  NO_FOLDER_LISTS, applyListAnswer, beginAsk, childOf, dropRequests, findPlaceAt, giveUpAsk, isLongList, listKey, nextAhead, placeKey, pruneLists, retryAsk, retryWaitMs, viewList,
  type FolderLists, type ListAsk, type ListTrouble, type PlaceTarget,
} from "../../folder-lists";

const CODE: PlaceTarget = { machineId: "m1", place: { folderName: "code", folderPath: "/x/code", subfolderPath: [] } };
const APPS = childOf(CODE, "apps");
const askFor = (target: PlaceTarget, changes: Partial<ListAsk> = {}): ListAsk => ({ target, search: "", isAhead: false, ...changes });
const names = (requestId: string, list: string[], hasMore = false) => ({ type: "subfolders" as const, requestId, names: list, hasMore });
const problem = (requestId: string, code: Exclude<ListTrouble, "no-answer">) => ({ type: "subfolders" as const, requestId, problem: code });
const keyOf = (target: PlaceTarget, search = "") => listKey(target, search);
const listed = (state: FolderLists, target: PlaceTarget, list: string[], hasMore = false) => applyListAnswer(beginAsk(state, askFor(target), "r"), names("r", list, hasMore));
const machine = (changes: Partial<MachineSummary> = {}): MachineSummary => ({
  machineId: "m1", machineName: "atlas", isConnected: true, areFoldersReady: true, folders: [{ folderName: "code", path: "/x/code" }], recentFolders: [], sessions: [], accounts: null, ...changes,
});

describe("asking", () => {
  test("quick A → B → A: only the newest ask for A counts, and B's answer stays B's", () => {
    const asked = [["a1", CODE], ["b1", APPS], ["a2", CODE]].reduce((state, [id, target]) => beginAsk(state, askFor(target as PlaceTarget), id as string), NO_FOLDER_LISTS);
    const state = [names("a1", ["old"]), names("a2", ["new"]), names("b1", ["web"])].reduce(applyListAnswer, asked);
    expect(state.lists[keyOf(CODE)]?.names).toEqual(["new"]);
    expect(state.lists[keyOf(APPS)]?.names).toEqual(["web"]);
    expect(state.requests).toEqual({});
  });

  test("unknown, duplicate and late answers change nothing", () => {
    const state = listed(NO_FOLDER_LISTS, CODE, ["apps"]);
    expect(applyListAnswer(state, names("r", ["again"]))).toBe(state);
    expect(applyListAnswer(state, problem("nobody", "missing"))).toBe(state);
    const timedOut = giveUpAsk(beginAsk(state, askFor(CODE), "late"), keyOf(CODE), "late");
    expect(applyListAnswer(timedOut, names("late", ["x"]))).toBe(timedOut);
  });

  test("a late search answer never changes another search's list", () => {
    const asked = beginAsk(beginAsk(NO_FOLDER_LISTS, askFor(CODE, { search: "we" }), "s1"), askFor(CODE, { search: "web" }), "s2");
    const state = [names("s2", ["web"]), names("s1", ["we", "web"])].reduce(applyListAnswer, asked);
    expect(state.lists[keyOf(CODE, "web")]?.names).toEqual(["web"]);
  });

  const first = listed(NO_FOLDER_LISTS, CODE, ["a", "b"], true);
  const more = applyListAnswer(beginAsk(first, askFor(CODE, { after: "b" }), "m"), names("m", ["c", "d"], true));
  test("the next part goes after what's shown; only ⟳ starts again from the top", () => {
    expect(more.lists[keyOf(CODE)]).toMatchObject({ names: ["a", "b", "c", "d"], hasMore: true });
    const refreshed = applyListAnswer(beginAsk(more, askFor(CODE, { isFresh: true }), "f"), names("f", ["a", "b"], true));
    expect(refreshed.lists[keyOf(CODE)]).toMatchObject({ names: ["a", "b"], hasMore: true });
  });

  test("an update in the background keeps what Show more added, if the two still meet", () => {
    const updated = (list: string[], hasMore: boolean) => {
      const { names: shown, hasMore: isMore } = listed(more, CODE, list, hasMore).lists[keyOf(CODE)]!;
      return [shown, isMore];
    };
    expect(updated(["a", "a2", "b"], true)).toEqual([["a", "a2", "b", "c", "d"], true]);
    expect(updated(["new", "newer"], true)).toEqual([["new", "newer"], true]);
    expect(updated(["a", "b"], false)).toEqual([["a", "b"], false]);
    // Nothing was added after it, so whether there's more is the update's to say.
    expect(listed(listed(NO_FOLDER_LISTS, CODE, ["a", "b"], false), CODE, ["a", "b"], true).lists[keyOf(CODE)]?.hasMore).toBe(true);
  });

  test("an update in the background doesn't take the place of Show more; ⟳ does", () => {
    const asking = beginAsk(first, askFor(CODE, { after: "b" }), "more");
    expect(beginAsk(asking, askFor(CODE), "update")).toBe(asking);
    expect(beginAsk(asking, askFor(CODE, { isFresh: true }), "fresh").requests[keyOf(CODE)]?.requestId).toBe("fresh");
  });

  test("a long list stays long once Show more has brought all of it", () => {
    const all = (count: number) => ({ target: CODE, names: Array<string>(count).fill("a"), hasMore: false, problem: null });
    expect(isLongList(all(LIMITS.maxSubfoldersListed))).toBe(false);
    expect(isLongList({ ...all(LIMITS.maxSubfoldersListed), hasMore: true })).toBe(true);
    expect(isLongList(all(LIMITS.maxSubfoldersListed + 1))).toBe(true);
    expect(isLongList(undefined)).toBe(false);
  });

  test("the same name at another path, or on another machine, is another place", () => {
    const moved = { ...CODE, place: { ...CODE.place, folderPath: "/y/lab" } };
    expect(placeKey(moved)).not.toBe(placeKey(CODE));
    expect(placeKey({ ...CODE, machineId: "m2" })).not.toBe(placeKey(CODE));
    expect(placeKey({ ...CODE, place: { ...CODE.place, folderName: "renamed" } })).toBe(placeKey(CODE));
  });
});

describe("retries and problems", () => {
  test("busy is asked again once; then it's shown", () => {
    const waiting = applyListAnswer(beginAsk(NO_FOLDER_LISTS, askFor(CODE), "r1"), problem("r1", "busy"));
    expect(waiting.requests[keyOf(CODE)]).toMatchObject({ requestId: "r1", retryFor: "busy" });
    const again = applyListAnswer(retryAsk(waiting, keyOf(CODE), "r1"), problem("r1", "busy"));
    expect(again.requests).toEqual({});
    expect(again.lists[keyOf(CODE)]?.problem).toBe("busy");
  });

  // The page keeps one retry timer per waiting record, so another list's asks
  // and answers must leave that record as it is, or its wait starts over.
  test("a list waiting to be asked again stays the same record while other lists are asked and answered", () => {
    const waiting = applyListAnswer(beginAsk(NO_FOLDER_LISTS, askFor(CODE), "r1"), problem("r1", "not-ready"));
    const record = waiting.requests[keyOf(CODE)];
    const searching = beginAsk(waiting, askFor(CODE, { search: "a" }), "s1");
    const answered = applyListAnswer(searching, names("s1", ["apps"]));
    expect([searching, answered].map(({ requests }) => requests[keyOf(CODE)])).toEqual([record, record]);
    expect(answered.requests[keyOf(CODE)]).toBe(record!);
  });

  test("not ready is asked again until time runs out", () => {
    const ask = (state: FolderLists) => applyListAnswer(retryAsk(state, keyOf(CODE), "r1"), problem("r1", "not-ready"));
    const waiting = [1, 2, 3].reduce(ask, beginAsk(NO_FOLDER_LISTS, askFor(CODE), "r1"));
    // A duplicate while it waits isn't its answer.
    expect(applyListAnswer(waiting, names("r1", ["apps"]))).toBe(waiting);
    const request = waiting.requests[keyOf(CODE)]!;
    expect([retryWaitMs(request), retryWaitMs({ ...request, retryFor: "busy" })]).toEqual([RETRY_NOT_READY_MS, RETRY_BUSY_MS]);
    expect(giveUpAsk(waiting, keyOf(CODE), "r1").lists[keyOf(CODE)]?.problem).toBe("not-ready");
  });

  test("a search on screen says the folder's gone when the whole list finds out, instead of loading forever", () => {
    const wholeWaits = applyListAnswer(beginAsk(NO_FOLDER_LISTS, askFor(CODE), "whole"), problem("whole", "busy"));
    const searched = applyListAnswer(beginAsk(wholeWaits, askFor(CODE, { search: "a" }), "search"), names("search", ["apps"]));
    const gone = applyListAnswer(retryAsk(searched, keyOf(CODE), "whole"), problem("whole", "missing"));
    expect(viewList({ list: gone.lists[keyOf(CODE, "a")], isSearch: true, isPageConnected: true, isMachineConnected: true })).toMatchObject({ isLoading: false, message: "No such folder", canStart: false });
  });

  test("offline is asked again too, in case the machine is on its way back", () => {
    const waiting = applyListAnswer(beginAsk(NO_FOLDER_LISTS, askFor(CODE), "r1"), problem("r1", "offline"));
    expect(waiting.requests[keyOf(CODE)]).toMatchObject({ requestId: "r1", retryFor: "offline" });
    expect(applyListAnswer(retryAsk(waiting, keyOf(CODE), "r1"), names("r1", ["apps"])).lists[keyOf(CODE)]?.names).toEqual(["apps"]);
    expect(giveUpAsk(waiting, keyOf(CODE), "r1").lists[keyOf(CODE)]?.problem).toBe("offline");
  });

  test("a report that removes nothing leaves the requests as they are, so it can't hold up a retry", () => {
    const state = beginAsk(listed(NO_FOLDER_LISTS, CODE, ["apps"]), askFor(APPS), "r");
    const pruned = pruneLists(state, [machine()]);
    expect(pruned.requests).toBe(state.requests);
    expect(pruned.lists).toBe(state.lists);
  });

  test("a newer ask isn't ended or sent again by an older one's timers", () => {
    const state = beginAsk(beginAsk(NO_FOLDER_LISTS, askFor(CODE), "old"), askFor(CODE), "new");
    expect(giveUpAsk(state, keyOf(CODE), "old")).toBe(state);
    expect(retryAsk(state, keyOf(CODE), "old")).toBe(state);
  });

  test.each(["missing", "invalid", "not-allowed", "unreadable"] as const)("%s ends the place's lists, searches too", (code) => {
    const known = applyListAnswer(beginAsk(listed(NO_FOLDER_LISTS, CODE, ["apps"]), askFor(CODE, { search: "a" }), "s"), names("s", ["apps"]));
    const state = applyListAnswer(beginAsk(listed(known, APPS, ["web"]), askFor(CODE, { search: "b" }), "r"), problem("r", code));
    expect(state.lists[keyOf(CODE)]).toMatchObject({ names: null, problem: code });
    expect(state.lists[keyOf(CODE, "a")]).toMatchObject({ names: null, problem: code });
    expect(state.lists[keyOf(CODE, "b")]).toMatchObject({ names: null, problem: code });
    expect(state.lists[keyOf(APPS)]?.names).toEqual(["web"]);
  });

  test.each(["slow", "failed"] as const)("%s keeps the remembered list", (code) => {
    const state = applyListAnswer(beginAsk(listed(NO_FOLDER_LISTS, CODE, ["apps"]), askFor(CODE), "r"), problem("r", code));
    expect(state.lists[keyOf(CODE)]).toMatchObject({ names: ["apps"], problem: code });
  });

  test("a dropped connection forgets what was asked, and keeps the lists", () => {
    const state = dropRequests(beginAsk(listed(NO_FOLDER_LISTS, CODE, ["apps"]), askFor(APPS), "r"));
    expect(state.requests).toEqual({});
    expect(state.lists[keyOf(CODE)]?.names).toEqual(["apps"]);
  });
});

describe("remembering", () => {
  test("only so many lists are kept, the oldest going first", () => {
    const places = Array.from({ length: MAX_REMEMBERED_LISTS + 1 }, (_, index) => childOf(CODE, `f${index}`));
    const state = places.reduce((current, place) => listed(current, place, []), NO_FOLDER_LISTS);
    expect(Object.keys(state.lists)).toHaveLength(MAX_REMEMBERED_LISTS);
    expect(state.lists[keyOf(places[0]!)]).toBeUndefined();
  });

  test("a removed folder, a changed path or a removed machine takes its lists and requests; a rename doesn't", () => {
    const state = beginAsk(listed(NO_FOLDER_LISTS, CODE, ["apps"]), askFor(APPS), "r");
    const left = (machines: MachineSummary[]) => {
      const pruned = pruneLists(state, machines);
      return [Object.keys(pruned.lists).length, Object.keys(pruned.requests).length];
    };
    expect(left([machine({ folders: [] })])).toEqual([0, 0]);
    expect(left([machine({ folders: [{ folderName: "code", path: "/y/lab" }] })])).toEqual([0, 0]);
    expect(left([])).toEqual([0, 0]);
    expect(left([machine({ folders: [{ folderName: "renamed", path: "/x/code" }] })])).toEqual([1, 1]);
    expect(left([machine({ folders: null })])).toEqual([1, 1]);
    // Offline, it has lost the answer, so the open folder asks again later.
    expect(left([machine({ isConnected: false })])).toEqual([1, 0]);
  });
});

describe("loading ahead", () => {
  const children = Array.from({ length: MAX_AHEAD_PLACES + 5 }, (_, index) => childOf(CODE, `f${index}`));
  const load = (state: FolderLists, target: PlaceTarget, id: string) => beginAsk(state, askFor(target, { isAhead: true }), id);

  test("a couple at a time, up to the limit, and only the places it's given", () => {
    expect(nextAhead(NO_FOLDER_LISTS, children)).toEqual(children.slice(0, MAX_AHEAD_AT_ONCE));
    const loadAll = (state: FolderLists): FolderLists => {
      const next = nextAhead(state, children);
      return next.length === 0 ? state : loadAll(next.reduce((current, target) => listed(current, target, ["deeper"]), state));
    };
    expect(Object.keys(loadAll(NO_FOLDER_LISTS).lists)).toHaveLength(MAX_AHEAD_PLACES);
  });

  test("it waits while something someone asked for is loading, and takes nothing's place", () => {
    const asked = beginAsk(NO_FOLDER_LISTS, askFor(CODE), "click");
    expect(nextAhead(asked, children)).toEqual([]);
    expect(load(asked, CODE, "ahead")).toBe(asked);
    const clicked = beginAsk(load(NO_FOLDER_LISTS, APPS, "ahead"), askFor(APPS), "click");
    expect(applyListAnswer(clicked, problem("ahead", "busy"))).toBe(clicked);
  });

  test("a failure shows nothing and isn't tried again, until the place is opened", () => {
    const failed = applyListAnswer(load(NO_FOLDER_LISTS, APPS, "ahead"), problem("ahead", "unreadable"));
    expect(failed.lists).toEqual({});
    expect(nextAhead(failed, [APPS])).toEqual([]);
    expect(nextAhead(giveUpAsk(load(NO_FOLDER_LISTS, APPS, "ahead"), keyOf(APPS), "ahead"), [APPS])).toEqual([]);
    expect(beginAsk(failed, askFor(APPS), "click").requests[keyOf(APPS)]).toMatchObject({ isAhead: false });
  });
});

describe("what an address means", () => {
  const address = { machineName: "atlas", folderName: "code", subfolderPath: ["apps"] };
  test("it waits for the machine list, and for the machine's folders, before saying there's none", () => {
    expect(findPlaceAt(null, address)).toBe("loading");
    expect(findPlaceAt([machine({ folders: null })], address)).toBe("loading");
    expect(findPlaceAt([machine({ folders: null, isConnected: false })], address)).toBe("offline");
    expect(findPlaceAt([], address)).toBe("none");
    expect(findPlaceAt([machine({ folders: [] })], address)).toBe("none");
    expect(findPlaceAt(null, null)).toBe("none");
  });
  test("a known one is its machine and place", () => {
    expect(findPlaceAt([machine()], address)).toEqual({ machine: machine(), target: APPS });
  });
});

describe("what a folder's page shows", () => {
  const ONLINE = { isSearch: false, isPageConnected: true, isMachineConnected: true };
  const list = { target: CODE, names: ["apps"], hasMore: false, problem: null };
  const request = beginAsk(NO_FOLDER_LISTS, askFor(CODE), "r").requests[keyOf(CODE)]!;
  const withProblem = (code: ListTrouble, shown: string[] | null = null) => viewList({ ...ONLINE, list: { ...list, names: shown, problem: code } });

  test("loading: placeholders, + on, ⟳ off", () => {
    expect(viewList({ ...ONLINE, request })).toMatchObject({ isLoading: true, message: null, canStart: true, canRefresh: false });
  });
  test("a remembered list shows at once while it's updated", () => {
    expect(viewList({ ...ONLINE, list, request })).toMatchObject({ names: ["apps"], isLoading: false, isDimmed: false, canRefresh: false });
  });
  test("an empty list, a search with no matches, and one that has more but no names yet", () => {
    const empty = { ...list, names: [] };
    expect(viewList({ ...ONLINE, list: empty })).toMatchObject({ message: "No subfolders", isProblem: false, canStart: true });
    expect(viewList({ ...ONLINE, list: empty, isSearch: true }).message).toBe("No matches");
    expect(viewList({ ...ONLINE, list: { ...empty, hasMore: true } }).message).toBeNull();
  });
  test("offline and reconnecting: dimmed rows, nothing but moving around works", () => {
    const off = { isDimmed: true, names: ["apps"], canStart: false, canRefresh: false, isLoading: false };
    expect(viewList({ ...ONLINE, list, isMachineConnected: false })).toMatchObject({ ...off, message: "Offline" });
    expect(viewList({ ...ONLINE, list, isPageConnected: false })).toMatchObject({ ...off, message: "Reconnecting" });
  });
  test.each([
    ["slow", true], ["busy", true], ["failed", true], ["no-answer", true], ["unreadable", true],
    ["missing", false], ["invalid", false], ["not-allowed", false], ["not-ready", false], ["offline", false],
  ] as const)("%s says so, with ⟳ on, and + on: %p", (code, canStart) => {
    const view = withProblem(code);
    expect(view).toMatchObject({ isProblem: true, isLoading: false, canRefresh: true, canStart });
    expect(view.message).toBeTruthy();
  });
  test("a problem that may pass dims the remembered rows", () => {
    expect(withProblem("slow", ["apps"])).toMatchObject({ names: ["apps"], isDimmed: true });
  });
});
