import { describe, expect, test } from "bun:test";
import { readMachineToServer, readPageToServer, readServerToMachine } from "../../message-readers";
import { LIMITS } from "../../limits";

const PLACE = { folderName: "talos", folderPath: "/home/joe/talos", subfolderPath: ["apps", "web"] };

describe("answers about places", () => {
  test.each([
    [{ type: "subfolders", requestId: "r1", names: ["web", ".git"], hasMore: false }],
    [{ type: "subfolders", requestId: "r1", problem: "slow" }],
    [{ type: "image", requestId: "r1", image: { mediaType: "image/png", dataBase64: "aGk=" } }],
    [{ type: "image", requestId: "r1", problem: "That file isn't allowed" }],
    [{ type: "session-started", requestId: "r1", sessionId: "web" }],
    [{ type: "start-failed", requestId: "r1", problem: "unknown" }],
  ])("keeps a good one %#", (answer) => {
    expect(readMachineToServer(answer) as unknown).toEqual(answer);
  });
  test.each([
    ["no id", { type: "subfolders", names: [], hasMore: false }],
    ["an image with no id", { type: "image", problem: "no" }],
    ["no image and no problem", { type: "image", requestId: "r1" }],
    ["an image and a problem", { type: "image", requestId: "r1", problem: "no", image: { mediaType: "image/png", dataBase64: "aGk=" } }],
    ["an image of another kind", { type: "image", requestId: "r1", image: { mediaType: "image/svg+xml", dataBase64: "aGk=" } }],
    ["an image that's too big", { type: "image", requestId: "r1", image: { mediaType: "image/png", dataBase64: "A".repeat(LIMITS.maxImageBase64Length + 4) } }],
    ["names and a problem", { type: "subfolders", requestId: "r1", names: [], hasMore: false, problem: "slow" }],
    ["too many names", { type: "subfolders", requestId: "r1", names: Array(LIMITS.maxSubfoldersListed + 1).fill("a"), hasMore: true }],
    ["a name that isn't one", { type: "subfolders", requestId: "r1", names: ["a/b"], hasMore: false }],
    ["its own problem text, which could hold a path", { type: "start-failed", requestId: "r1", problem: "ENOENT /Users/joe" }],
    ["a problem only starts have", { type: "subfolders", requestId: "r1", problem: "unknown" }],
  ])("drops one with %s", (_name, answer) => {
    expect(readMachineToServer(answer)).toBeNull();
  });
});

describe("readPageToServer", () => {
  test.each([
    [{ type: "ping" }],
    [{ type: "ping", machineId: "m1" }],
    [{ type: "start-session", machineId: "m1", place: PLACE, requestId: "r1" }],
    [{ type: "list-subfolders", machineId: "m1", place: PLACE, requestId: "r1" }],
    [{ type: "read-image", machineId: "m1", sessionId: "fix", imageId: "0b1f6a52-3c1d-4f5e-8a90-1234567890ab", requestId: "r1" }],
    [{ type: "list-subfolders", machineId: "m1", place: PLACE, search: "we", after: "web", isAhead: true, requestId: "r1" }],
    // A bad name is kept, so its handler can answer "invalid".
    [{ type: "list-subfolders", machineId: "m1", place: { ...PLACE, subfolderPath: [".."] }, requestId: "r1" }],
    [{ type: "start-session", machineId: "m1", place: PLACE, name: "Fix the Login @ home", requestId: "r1" }],
    [{ type: "rename-session", machineId: "m1", sessionId: "fix", name: "Fix the login, again", requestId: "r1" }],
    [{ type: "send-to-session", machineId: "m1", sessionId: "fix", text: "hi", images: [] }],
    [{ type: "stop-session", machineId: "m1", sessionId: "fix" }],
    [{ type: "interrupt-session", machineId: "m1", sessionId: "fix" }],
    [{ type: "hand-off-session", machineId: "m1", sessionId: "fix", requestId: "r1" }],
    [{ type: "set-handoff-settings", machineId: "m1", settings: { isAuto: true, warnPercent: 60, autoPercent: 80, timing: "after-task" }, requestId: "r1" }],
    [{ type: "save-loop", machineId: "m1", sessionId: "fix", change: { action: "start", message: { text: "check the build" }, schedule: "0 * * * *", limit: { runs: 24 } }, requestId: "r1" }],
    [{ type: "save-loop", machineId: "m1", sessionId: "fix", change: { action: "edit", schedule: "0 9 * * *", limit: { untilMs: 5 } } }],
    [{ type: "stop-loop", machineId: "m1", sessionId: "fix", requestId: "r1" }],
    [{ type: "send-waiting-now", machineId: "m1", sessionId: "fix", messageId: "w1", requestId: "r1" }],
    [{ type: "ask-for-output", machineId: "m1", sessionId: "fix", kind: "status" }],
    [{ type: "answer-output", machineId: "m1", sessionId: "fix", outputId: "o1", choice: 1 }],
  ])("keeps a good message %#", (message) => {
    expect(readPageToServer(message) as unknown).toEqual(message);
  });

  test("sending with no images is an empty list", () => {
    expect(readPageToServer({ type: "send-to-session", machineId: "m1", sessionId: "fix", text: "hi" })).toEqual({
      type: "send-to-session",
      machineId: "m1",
      sessionId: "fix",
      text: "hi",
      images: [],
    });
  });

  test.each([
    ["a number as the session name (it crashed the server)", { type: "start-session", machineId: "m1", place: PLACE, requestId: "r1", name: 5 }],
    ["a rename to nothing", { type: "rename-session", machineId: "m1", sessionId: "fix", name: "" }],
    ["a rename with a line break", { type: "rename-session", machineId: "m1", sessionId: "fix", name: "two\nlines" }],
    ["a path as the session name", { type: "stop-session", machineId: "m1", sessionId: "../.." }],
    ["an old start, with no place", { type: "start-session", machineId: "m1", folderName: "talos", requestId: "r1" }],
    ["a start with no id", { type: "start-session", machineId: "m1", place: PLACE }],
    ["an image with no request id", { type: "read-image", machineId: "m1", sessionId: "fix", imageId: "0b1f6a52-3c1d-4f5e-8a90-1234567890ab" }],
    ["an image id that's a path", { type: "read-image", machineId: "m1", sessionId: "fix", imageId: "../../credentials.json", requestId: "r1" }],
    ["an image id with more after it", { type: "read-image", machineId: "m1", sessionId: "fix", imageId: "0b1f6a52-3c1d-4f5e-8a90-1234567890ab/..", requestId: "r1" }],
    ["an image in a session name that's a path", { type: "read-image", machineId: "m1", sessionId: "..", imageId: "0b1f6a52-3c1d-4f5e-8a90-1234567890ab", requestId: "r1" }],
    ["a list with no id", { type: "list-subfolders", machineId: "m1", place: PLACE }],
    ["a place whose subfolders aren't text", { type: "list-subfolders", machineId: "m1", place: { ...PLACE, subfolderPath: [1] }, requestId: "r1" }],
    ["a search that's too long", { type: "list-subfolders", machineId: "m1", place: PLACE, search: "x".repeat(LIMITS.maxSubfolderSearchLength + 1), requestId: "r1" }],
    ["no machine", { type: "stop-session", sessionId: "fix" }],
    ["text that isn't text", { type: "send-to-session", machineId: "m1", sessionId: "fix", text: { a: 1 } }],
    ["text too long", { type: "send-to-session", machineId: "m1", sessionId: "fix", text: "x".repeat(LIMITS.maxSentTextLength + 1) }],
    ["bad images", { type: "send-to-session", machineId: "m1", sessionId: "fix", text: "", images: [{ mediaType: "text/html", dataBase64: "" }] }],
    ["an answer with no output id", { type: "answer-output", machineId: "m1", sessionId: "fix", choice: 0 }],
    ["an answer picking a choice that can't exist", { type: "answer-output", machineId: "m1", sessionId: "fix", outputId: "o1", choice: LIMITS.maxDecisionChoices }],
    ["an answer whose choice isn't a whole number", { type: "answer-output", machineId: "m1", sessionId: "fix", outputId: "o1", choice: 0.5 }],
    ["an unknown type", { type: "delete-everything", machineId: "m1" }],
    ["not an object", "ping"],
  ])("drops %s", (_name, message) => {
    expect(readPageToServer(message)).toBeNull();
  });
});

describe("readServerToMachine", () => {
  test.each([
    [{ type: "ping", id: "p1" }],
    [{ type: "machine-name", machineName: "atlas" }],
    [{ type: "rename-folder", folderName: "talos", newFolderName: "Talos Two" }],
    [{ type: "start-session", place: PLACE, sessionId: "fix", name: "Fix it", requestId: "r1" }],
    [{ type: "rename-session", sessionId: "fix", name: "Fixed", requestId: "r1" }],
    [{ type: "list-subfolders", place: PLACE, search: "we", requestId: "r1" }],
    [{ type: "read-image", sessionId: "fix", imageId: "0b1f6a52-3c1d-4f5e-8a90-1234567890ab", requestId: "r1" }],
    [{ type: "send-to-session", sessionId: "fix", text: "hi", images: [] }],
    [{ type: "stop-session", sessionId: "fix" }],
    [{ type: "interrupt-session", sessionId: "fix", requestId: "r1" }],
    [{ type: "hand-off-session", sessionId: "fix", requestId: "r1" }],
    [{ type: "set-handoff-settings", settings: { isAuto: true, warnPercent: 60, autoPercent: 80, timing: "after-task" }, requestId: "r1" }],
    [{ type: "save-loop", sessionId: "fix", change: { action: "start", message: { text: "check the build" }, schedule: "0 * * * *", limit: { runs: 24 } }, requestId: "r1" }],
    [{ type: "stop-loop", sessionId: "fix", requestId: "r1" }],
    [{ type: "send-waiting-now", sessionId: "fix", messageId: "w1", requestId: "r1" }],
    [{ type: "ask-for-output", sessionId: "fix", kind: "status" }],
    [{ type: "answer-output", sessionId: "fix", outputId: "o1", choice: 0 }],
  ])("keeps a good message %#", (message) => {
    expect(readServerToMachine(message) as unknown).toEqual(message);
  });

  test.each([
    ["a path as the session name (it could delete the home folder)", { type: "start-session", place: PLACE, sessionId: "../..", name: "x", requestId: "r1" }],
    ["a path as the folder name", { type: "rename-folder", folderName: "../..", newFolderName: "x" }],
    ["a machine name with odd characters", { type: "machine-name", machineName: "atlas/../x" }],
    ["an unknown type", { type: "run-command", command: "rm -rf ~" }],
  ])("drops %s", (_name, message) => {
    expect(readServerToMachine(message)).toBeNull();
  });
});

describe("readMachineToServer", () => {
  test("keeps entries for a plainly named session", () => {
    const message = { type: "session-entries", sessionId: "fix", entries: [{ kind: "text", position: 0, entryId: "a", text: "hi" }] };
    expect(readMachineToServer(message) as unknown).toEqual(message);
  });
  test("leaves an oddly named session out of a session list", () => {
    expect(readMachineToServer({ type: "sessions", sessions: [{ sessionId: "a b", name: "a b", folderName: "talos", path: "/work", state: "idle" }] }) as unknown).toEqual({ type: "sessions", sessions: [] });
  });
  test("keeps a short error", () => {
    expect(readMachineToServer({ type: "error", message: "That question has closed" }) as unknown).toEqual({ type: "error", message: "That question has closed" });
  });
  test("keeps a machine's accounts, with no login in them", () => {
    const accounts = { accounts: [{ name: "work", limits: [{ name: "weekly", percent: 30, resetsAtMs: 9 }], readAtMs: 1 }], current: "work", reason: "held", rules: null };
    expect(readMachineToServer({ type: "accounts", accounts }) as unknown).toEqual({ type: "accounts", accounts });
    expect(readMachineToServer({ type: "accounts", accounts: { ...accounts, accounts: [{ ...accounts.accounts[0], token: "secret" }] } }) as unknown).toEqual({ type: "accounts", accounts });
  });

  test.each([
    ["entries for an oddly named session", { type: "session-entries", sessionId: "../x", entries: [] }],
    ["a folder with an odd name", { type: "folders", folders: [{ folderName: "../x", path: "/tmp" }] }],
    ["a pong with no id", { type: "pong" }],
    ["accounts missing", { type: "accounts" }],
    ["accounts with an odd account name", { type: "accounts", accounts: { accounts: [{ name: "a b", limits: [], readAtMs: null }], current: null, reason: "x", rules: null } }],
    ["an error too long to show", { type: "error", message: "x".repeat(LIMITS.maxMachineErrorLength + 1) }],
  ])("drops %s", (_name, message) => {
    expect(readMachineToServer(message)).toBeNull();
  });
});

describe("every reader turns down empty or out-of-range values", () => {
  test.each([
    ["page ping to an empty machine", readPageToServer, { type: "ping", machineId: "" }],
    ["page answer with an empty output id", readPageToServer, { type: "answer-output", machineId: "m1", sessionId: "fix", outputId: "", choice: 0 }],
    ["page answer picking choice -1", readPageToServer, { type: "answer-output", machineId: "m1", sessionId: "fix", outputId: "o1", choice: -1 }],
    ["page ask for an empty kind", readPageToServer, { type: "ask-for-output", machineId: "m1", sessionId: "fix", kind: "" }],
    ["page new session named too long", readPageToServer, { type: "start-session", machineId: "m1", place: PLACE, requestId: "r1", name: "x".repeat(LIMITS.maxNameTextLength + 1) }],
    ["server ping with an empty id", readServerToMachine, { type: "ping", id: "" }],
    ["server rename to an empty name", readServerToMachine, { type: "rename-folder", folderName: "talos", newFolderName: "" }],
    ["server send with text that isn't text", readServerToMachine, { type: "send-to-session", sessionId: "fix", text: { a: 1 } }],
    ["server send with bad images", readServerToMachine, { type: "send-to-session", sessionId: "fix", text: "hi", images: [{ mediaType: "text/html", dataBase64: "" }] }],
    ["machine error with no text", readMachineToServer, { type: "error", message: "" }],
  ])("drops a %s", (_name, read: (value: unknown) => unknown, message) => {
    expect(read(message)).toBeNull();
  });

  test.each([
    ["page", readPageToServer, { type: "other", machineId: "m1", sessionId: "fix", text: "hi" }],
    ["server", readServerToMachine, { type: "other", sessionId: "fix", text: "hi" }],
    ["machine", readMachineToServer, { type: "other", sessionId: "fix", entries: [] }],
  ])("drops an unknown type from the %s even when its other fields are good", (_side, read: (value: unknown) => unknown, message) => {
    expect(read(message)).toBeNull();
  });

  test.each([
    [{ type: "ping", machineId: "m".repeat(LIMITS.maxIdTextLength) }],
    [{ type: "send-to-session", machineId: "m1", sessionId: "fix", text: "x".repeat(LIMITS.maxSentTextLength), images: [] }],
    [{ type: "start-session", machineId: "m1", place: PLACE, name: "x".repeat(LIMITS.maxNameTextLength), requestId: "r1" }],
  ])("keeps a page message at exactly the limit %#", (message) => {
    expect(readPageToServer(message) as unknown).toEqual(message);
  });

  test.each([[{ type: "pong", id: "p1" }], [{ type: "folders", folders: [{ folderName: "talos", path: "/x" }], recentFolders: [{ path: "/x/web", startedAtMs: 1 }] }]])("keeps a good machine message %#", (message) => {
    expect(readMachineToServer(message) as unknown).toEqual(message);
  });
});

test("a recent folder that can't be read is left out, and the folders still come", () => {
  const folders = [{ folderName: "talos", path: "/x" }];
  const good = { path: "/x/web", startedAtMs: 1 };
  const bad = [null, { path: 1, startedAtMs: 1 }, { path: "/x", startedAtMs: "1" }, { path: "x".repeat(LIMITS.maxPathLength + 1), startedAtMs: 1 }];
  expect(readMachineToServer({ type: "folders", folders, recentFolders: [...bad, good, good] }) as unknown).toEqual({ type: "folders", folders, recentFolders: [good] });
  expect(readMachineToServer({ type: "folders", folders }) as unknown).toEqual({ type: "folders", folders, recentFolders: [] });
});

test("a request's id travels with its command and its error, and anything else is left off", () => {
  const answer = { type: "answer-output", machineId: "m1", sessionId: "fix", outputId: "o1", choice: 0 };
  expect(readPageToServer({ ...answer, requestId: "r1" })).toMatchObject({ requestId: "r1" });
  expect(readPageToServer({ ...answer, requestId: 5 })).not.toHaveProperty("requestId");
  expect(readServerToMachine({ type: "stop-session", sessionId: "fix", requestId: "r2" })).toMatchObject({ requestId: "r2" });
  expect(readMachineToServer({ type: "error", message: "closed", requestId: "r3" })).toEqual({ type: "error", message: "closed", requestId: "r3" });
  expect(readServerToMachine({ type: "machine-name", machineName: "atlas", requestId: "r4" })).not.toHaveProperty("requestId");
});

describe("a returned message from a machine", () => {
  test("keeps its session, text and request id", () => {
    const returned = { type: "message-returned", sessionId: "fix", text: "try again", requestId: "r1" };
    expect(readMachineToServer(returned) as unknown).toEqual(returned);
  });
  test.each([
    ["empty text, from a message of images only", ""],
    ["text longer than a saved entry, up to what a page may send", "x".repeat(LIMITS.maxSentTextLength)],
  ])("keeps %s", (_name, text) => {
    const returned = { type: "message-returned", sessionId: "fix", text };
    expect(readMachineToServer(returned) as unknown).toEqual(returned);
  });
  test.each([
    ["a path as the session name", { type: "message-returned", sessionId: "../x", text: "hi" }],
    ["text too long", { type: "message-returned", sessionId: "fix", text: "x".repeat(LIMITS.maxSentTextLength + 1) }],
    ["no text", { type: "message-returned", sessionId: "fix" }],
  ])("drops %s", (_name, message) => {
    expect(readMachineToServer(message)).toBeNull();
  });
});

describe("answers to Claude's questions", () => {
  const answer = { type: "answer-questions", machineId: "m1", sessionId: "fix", toolUseId: "t1", answers: [{ choices: [1] }, { choices: [], text: "12 mm" }] };

  test("travel whole, with their request's id", () => {
    expect(readPageToServer({ ...answer, requestId: "r1" }) as unknown).toEqual({ ...answer, requestId: "r1" });
    const { machineId: _left, ...forMachine } = answer;
    expect(readServerToMachine({ ...forMachine, requestId: "r1" }) as unknown).toEqual({ ...forMachine, requestId: "r1" });
  });

  test.each([
    ["none", []],
    ["too many", Array(LIMITS.maxAskedQuestions + 1).fill({ choices: [0] })],
    ["no choices", [{ text: "x" }]],
    ["a choice past the most", [{ choices: [LIMITS.maxQuestionOptions] }]],
    ["a choice that isn't a number", [{ choices: ["0"] }]],
    ["words that are too long", [{ choices: [], text: "x".repeat(LIMITS.maxOwnAnswerLength + 1) }]],
  ])("are dropped if they're wrong: %s", (_name, answers) => {
    expect(readPageToServer({ ...answer, answers })).toBeNull();
  });
});

test.each([
  [1, true],
  [10, true],
  [0, false],
  [11, false],
  [2.5, false],
  ["3", false],
  [undefined, false],
])("a reply length of %p: allowed is %p", (level, isAllowed) => {
  const { machineId, ...command } = { type: "set-reply-level", machineId: "m1", sessionId: "fix", level };
  expect(readPageToServer({ machineId, ...command }) as unknown).toEqual(isAllowed ? { machineId, ...command } : null);
  expect(readServerToMachine(command) as unknown).toEqual(isAllowed ? command : null);
});
