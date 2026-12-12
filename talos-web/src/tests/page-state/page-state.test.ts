import { expect, test } from "bun:test";
import { LIMITS, type SessionEntry } from "talos-shared";
import { EMPTY_PAGE_STATE, addWaitingPrompt, applyOnPage, applyServerMessage, droppedPreviewUrls, forgetReturned, markWaitingUnconfirmed, returnLostPrompts } from "../../page-state";
import { sessionKey } from "../../session-rows";

const KEY = sessionKey("m1", "web");
const OTHER_KEY = sessionKey("m1", "api");
const prompt = (entryId: string, text: string): SessionEntry => ({ kind: "prompt", position: 0, entryId, text, imageCount: 0 });
const textEntry = (entryId: string, text: string): SessionEntry => ({ kind: "text", position: 0, entryId, text });
const entriesFor = (sessionId: string, entries: SessionEntry[]) =>
  ({ type: "session-entries", machineId: "m1", sessionId, entries }) as const;

test("a saved prompt clears its waiting copy; other entries don't", () => {
  const waiting = addWaitingPrompt(addWaitingPrompt(EMPTY_PAGE_STATE, "m1", "web", "hi", []), "m1", "web", "hi", []);
  const afterText = applyServerMessage(waiting, entriesFor("web", [textEntry("t1", "hi")]));
  expect(afterText.waitingPromptsBySession[KEY]).toHaveLength(2);
  const afterPrompt = applyServerMessage(afterText, entriesFor("web", [prompt("p1", "hi")]));
  expect(afterPrompt.waitingPromptsBySession[KEY]).toEqual([{ text: "hi", imagePreviewUrls: [] }]);
});

test("new entries add to the kept ones, for that session only", () => {
  const first = applyServerMessage(EMPTY_PAGE_STATE, entriesFor("web", [textEntry("t1", "one")]));
  const second = applyServerMessage(first, entriesFor("web", [textEntry("t2", "two")]));
  const other = applyServerMessage(second, entriesFor("api", [textEntry("t3", "three")]));
  expect(other.entriesBySession[KEY]?.map(({ entryId }) => entryId)).toEqual(["t1", "t2"]);
  expect(other.entriesBySession[OTHER_KEY]?.map(({ entryId }) => entryId)).toEqual(["t3"]);
});

test("a server error becomes the notice", () => {
  expect(applyServerMessage(EMPTY_PAGE_STATE, { type: "error", message: "No such session" }).notice).toBe("No such session");
});

test("machines and ping replies are kept", () => {
  const withMachines = applyServerMessage(EMPTY_PAGE_STATE, { type: "machines", machines: [] });
  const withPong = applyServerMessage(withMachines, { type: "pong", machineId: "m1", machineName: "atlas", roundTripMs: 12 });
  expect(withPong.machines).toEqual([]);
  expect(withPong.roundTripMsByMachineId).toEqual({ m1: 12 });
});

test("entries sent again after a reconnect merge in, so the conversation never blanks", () => {
  const state = addWaitingPrompt(applyServerMessage(EMPTY_PAGE_STATE, entriesFor("web", [textEntry("t1", "one")])), "m1", "web", "hi", []);
  const sentAgain = applyServerMessage(state, entriesFor("web", [textEntry("t1", "one")]));
  expect(sentAgain.entriesBySession[KEY]).toEqual([textEntry("t1", "one")]);
  expect(sentAgain.waitingPromptsBySession[KEY]).toHaveLength(1);
});

test("a machine the server doesn't know about yet keeps the sessions, folders and accounts this page last had", () => {
  const accounts = { accounts: [{ name: "work", limits: [], readAtMs: null }], current: "work", reason: "held", rules: null };
  const sessions = [{ sessionId: "web", name: "web", folderName: "talos", path: "/work", state: "idle" as const, asks: {}, openOutputs: [] }];
  const folders = [{ folderName: "talos", path: "/home/joe/talos" }];
  const recentFolders = [{ path: "/home/joe/talos/docs", startedAtMs: 1 }];
  const known = applyServerMessage(EMPTY_PAGE_STATE, { type: "machines", machines: [{ machineId: "m1", machineName: "m1", isConnected: true, areFoldersReady: false, folders, recentFolders, sessions, accounts }] });
  const afterRestart = applyServerMessage(known, { type: "machines", machines: [{ machineId: "m1", machineName: "m1", isConnected: false, areFoldersReady: false, folders: null, recentFolders: null, sessions: null, accounts: null }] });
  expect(afterRestart.machines).toEqual([{ machineId: "m1", machineName: "m1", isConnected: false, areFoldersReady: false, folders, recentFolders, sessions, accounts }]);
});

test("a waiting message is kept without its outer spaces, with its previews", () => {
  const state = addWaitingPrompt(EMPTY_PAGE_STATE, "m1", "web", "  hi\n", ["blob:a"]);
  expect(state.waitingPromptsBySession[KEY]).toEqual([{ text: "hi", imagePreviewUrls: ["blob:a"] }]);
});

test("a session that's gone forgets its entries, so a new one under its name starts fresh; an offline machine's are kept", () => {
  const session = (sessionId: string) => ({ sessionId, name: sessionId, folderName: "talos", path: "/work", state: "idle" as const, asks: {}, openOutputs: [] });
  const machine = (machineId: string, sessions: ReturnType<typeof session>[] | null) => ({ machineId, machineName: machineId, isConnected: sessions !== null, areFoldersReady: false, folders: null, recentFolders: null, sessions, accounts: null });
  const withEntries = [entriesFor("web", [textEntry("t1", "old")]), entriesFor("api", [textEntry("t2", "kept")]), { ...entriesFor("web", [textEntry("t3", "offline")]), machineId: "m2" }]
    .reduce(applyServerMessage, addWaitingPrompt(EMPTY_PAGE_STATE, "m1", "web", "hi", []));
  const afterStop = applyServerMessage(withEntries, { type: "machines", machines: [machine("m1", [session("api")]), machine("m2", null)] });
  expect(Object.keys(afterStop.entriesBySession).sort()).toEqual([OTHER_KEY, sessionKey("m2", "web")]);
  expect(afterStop.waitingPromptsBySession[KEY]).toBeUndefined();
});

test("a message longer than a saved prompt keeps still clears its waiting copy once it's saved", () => {
  const long = "x".repeat(LIMITS.maxEntryTextLength + 500);
  const waiting = addWaitingPrompt(EMPTY_PAGE_STATE, "m1", "web", long, []);
  const saved = applyServerMessage(waiting, entriesFor("web", [prompt("p1", long.slice(0, LIMITS.maxEntryTextLength))]));
  expect(saved.waitingPromptsBySession[KEY]).toEqual([]);
});

test("a waiting message's image previews are let go once it's saved or its session ends", () => {
  const waiting = addWaitingPrompt(addWaitingPrompt(EMPTY_PAGE_STATE, "m1", "web", "look", ["blob:1"]), "m1", "api", "see", ["blob:2"]);
  const saved = applyServerMessage(waiting, entriesFor("web", [{ kind: "prompt", position: 0, entryId: "p1", text: "look", imageCount: 1 }]));
  expect(droppedPreviewUrls(waiting, saved)).toEqual(["blob:1"]);
  const ended = applyServerMessage(saved, { type: "machines", machines: [{ machineId: "m1", machineName: "m1", isConnected: true, areFoldersReady: false, folders: [], recentFolders: [], sessions: [], accounts: null }] });
  expect(droppedPreviewUrls(saved, ended)).toEqual(["blob:2"]);
});

test("a refused send's waiting copy goes, and only that one", () => {
  const waiting = addWaitingPrompt(addWaitingPrompt(EMPTY_PAGE_STATE, "m1", "web", "first", [], "r1"), "m1", "web", "second", [], "r2");
  const refused = applyServerMessage(waiting, { type: "error", message: "atlas: Claude is asking permission; answer it first", requestId: "r1" });
  expect(refused.waitingPromptsBySession[KEY]?.map(({ text }) => text)).toEqual(["second"]);
  expect(refused.notice).toContain("asking permission");
});

test("a refused send goes back in the box with its images, since the box cleared when it was sent", () => {
  const image = { mediaType: "image/png" as const, dataBase64: "cG5n" };
  const waiting = addWaitingPrompt(EMPTY_PAGE_STATE, "m1", "web", "try this", ["blob:1"], "r1", [image]);
  const refused = applyServerMessage(waiting, { type: "error", message: "No such session", requestId: "r1" });
  expect(refused.returnedBySession[KEY]).toEqual({ text: "try this", images: [image] });
  expect(applyServerMessage(waiting, { type: "error", message: "No", requestId: "other" }).returnedBySession).toEqual({});
});

test("a refusal shows only on the page that sent its request, but still gives back the message", () => {
  const waiting = addWaitingPrompt(EMPTY_PAGE_STATE, "m1", "web", "try this", [], "r1");
  const refusal = { type: "error" as const, message: "No such session", requestId: "r1" };
  expect(applyOnPage(waiting, refusal, new Set(["r1"])).notice).toBe("No such session");
  const elsewhere = applyOnPage(waiting, refusal, new Set());
  expect(elsewhere.notice).toBeNull();
  expect(elsewhere.returnedBySession[KEY]?.text).toBe("try this");
  expect(applyOnPage(EMPTY_PAGE_STATE, { type: "error", message: "Bad message" }, new Set()).notice).toBe("Bad message");
});

test("after a dropped connection, a message neither saved nor waiting goes back in the box; the rest stay", () => {
  const image = { mediaType: "image/png" as const, dataBase64: "cG5n" };
  const sent = [["saved", "r1"], ["queued", "r2"], ["lost", "r3"]].reduce(
    (state, [text, requestId]) => addWaitingPrompt(state, "m1", "web", text!, [], requestId, text === "lost" ? [image] : []),
    EMPTY_PAGE_STATE,
  );
  const dropped = markWaitingUnconfirmed(sent);
  const session = { sessionId: "web", name: "web", folderName: "talos", path: "/work", state: "working" as const, asks: {}, openOutputs: [], waitingMessages: [{ id: "q1", text: "queued" }] };
  const listed = applyServerMessage(dropped, { type: "machines", machines: [{ machineId: "m1", machineName: "m1", isConnected: true, areFoldersReady: false, folders: [], recentFolders: [], sessions: [session], accounts: null }] });
  const savedAgain = applyServerMessage(listed, entriesFor("web", [prompt("p1", "saved")]));
  const checked = returnLostPrompts(savedAgain);
  expect(checked.waitingPromptsBySession[KEY]).toEqual([{ text: "queued", imagePreviewUrls: [], requestId: "r2" }]);
  expect(checked.returnedBySession[KEY]).toEqual({ text: "lost", images: [image] });
  expect(returnLostPrompts(sent)).toEqual(sent);
});

test("an old saved prompt sent again after a reconnect doesn't clear a new waiting one with the same text", () => {
  const holdsOldYes = applyServerMessage(EMPTY_PAGE_STATE, entriesFor("web", [prompt("p1", "yes")]));
  const dropped = markWaitingUnconfirmed(addWaitingPrompt(holdsOldYes, "m1", "web", "yes", [], "r1"));
  const replayed = applyServerMessage(dropped, entriesFor("web", [prompt("p1", "yes")]));
  expect(replayed.waitingPromptsBySession[KEY]).toEqual([{ text: "yes", imagePreviewUrls: [], requestId: "r1", isUnconfirmed: true }]);
});

test("a returned message goes back for the session's message box with the images this page sent, and its waiting copy goes", () => {
  const image = { mediaType: "image/png" as const, dataBase64: "cG5n" };
  const waiting = addWaitingPrompt(EMPTY_PAGE_STATE, "m1", "web", "try this", ["blob:1"], "r1", [image]);
  const returned = { type: "message-returned", machineId: "m1", sessionId: "web" } as const;
  const once = applyServerMessage(waiting, { ...returned, text: "try this", requestId: "r1" });
  expect(once.waitingPromptsBySession[KEY]).toEqual([]);
  expect(once.returnedBySession[KEY]).toEqual({ text: "try this", images: [image] });
  const twice = applyServerMessage(addWaitingPrompt(once, "m1", "web", "and this", []), { ...returned, text: "and this" });
  expect(twice.returnedBySession[KEY]).toEqual({ text: "try this\n\nand this", images: [image] });
  expect(forgetReturned(twice, KEY).returnedBySession).toEqual({});
});

test("a returned message with no request id (its page reconnected) goes to the page waiting on its text, and no other", () => {
  const image = { mediaType: "image/png" as const, dataBase64: "cG5n" };
  const returned = { type: "message-returned", machineId: "m1", sessionId: "web", text: "try this" } as const;
  const sender = addWaitingPrompt(addWaitingPrompt(EMPTY_PAGE_STATE, "m1", "web", "other", []), "m1", "web", "  try this ", ["blob:1"], "r1", [image]);
  const back = applyServerMessage(sender, returned);
  expect(back.waitingPromptsBySession[KEY]?.map(({ text }) => text)).toEqual(["other"]);
  expect(back.returnedBySession[KEY]).toEqual({ text: "try this", images: [image] });
  const otherTab = addWaitingPrompt(EMPTY_PAGE_STATE, "m1", "web", "something else", []);
  expect(applyServerMessage(otherTab, returned)).toBe(otherTab);
});
