import { afterEach, expect, test } from "bun:test";
import { createTestRenderer } from "@opentui/core/testing";
import type { Folder } from "talos-shared";
import { runApp, type AppEnd, type AppMachine } from "../../app/app";
import { updateWarning } from "../../app/app-view";
import { askChoice, askText, askYesNo, say, tell } from "../../ask";
import { folderWarning } from "../../confirm-folder";
import type { StatusFacts } from "../../service";
import type { Result, RunnerEvent, SessionSummary, SessionsConnection } from "../../talos-sessions";

const CODE: Folder = { folderName: "code", path: "/work/code" };
const session = (sessionId: string, more: Partial<SessionSummary> = {}): SessionSummary => ({
  sessionId,
  name: sessionId,
  folderName: "code",
  path: "/work/code/apps",
  state: "idle",
  asks: {},
  openOutputs: [],
  isTurnOver: true,
  ...more,
});
const FACTS: StatusFacts = {
  version: "abc1234",
  serverUrl: "wss://talos.example",
  machineName: "atlas",
  service: "running",
  connection: { machineName: "atlas", isConnected: true },
  sessionCount: 2,
};

let dispose = async () => {};
afterEach(async () => {
  await dispose();
  dispose = async () => {};
});

type Options = { width?: number; height?: number; running?: SessionSummary[]; machine?: Partial<AppMachine>; connection?: Partial<SessionsConnection> };
const openApp = async ({ width = 110, height = 34, running = [], machine = {}, connection = {} }: Options = {}) => {
  const setup = await createTestRenderer({ width, height, exitOnCtrlC: false });
  Object.assign(setup.renderer, { getPalette: async () => ({ defaultForeground: null, defaultBackground: null }) });
  const called: string[] = [];
  const listeners = new Set<(event: RunnerEvent) => void>();
  const emit = (event: RunnerEvent) => listeners.forEach((listener) => listener(event));
  const sessions = {
    isRunning: async () => true,
    sessions: async () => running,
    handoffSettings: async () => ({ isAuto: true, warnPercent: 60, autoPercent: 80, timing: "after-task" }),
    follow: (onEvent: (event: RunnerEvent) => void) => {
      listeners.add(onEvent);
      queueMicrotask(() => onEvent({ type: "sessions", sessions: running }));
      let stop = () => {};
      const ended = new Promise<void>((resolve) => (stop = () => (listeners.delete(onEvent), resolve())));
      return { stop: () => stop(), ended };
    },
    send: async (name: string, text: string): Promise<Result> => (called.push(`send ${name} ${text}`), { ok: true }),
    ...connection,
  } as unknown as SessionsConnection;
  const fake: AppMachine = {
    sessions,
    readFolders: async () => [CODE],
    readRecentFolders: async () => [{ path: "/work/code/apps", startedAtMs: 1 }],
    readLoops: async () => ({}),
    readAccounts: async () => null,
    loopSessionIds: async () => [],
    readStatus: async () => FACTS,
    listPlace: async () => ({ names: ["apps", "docs"], hasMore: false }),
    followLog: (isRunner, onLines) => {
      called.push(`follow ${isRunner ? "runner" : "talos"}`);
      onLines(["first line", "last line"]);
      return () => void called.push("stop log");
    },
    startSession: async (path, name) => (called.push(`start ${path} ${name ?? ""}`.trim()), "new-one"),
    changeFolder: async (command) => void called.push(JSON.stringify(command)),
    openSessionMenu: async (name) => (called.push(`menu ${name}`), null),
    openHandoffMenu: async () => null,
    startService: () => void called.push("start service"),
    stopService: () => void called.push("stop service"),
    openPage: () => void called.push("open page"),
    updateProblem: () => null,
    ...machine,
  };
  let how: AppEnd | null = null;
  const ended = runApp(setup.renderer, fake, { isColored: true }).then((end) => (how = end));
  dispose = async () => {
    if (how === null) setup.mockInput.pressKey("\x03");
    if (!setup.renderer.isDestroyed) setup.renderer.destroy();
    await ended;
    await Bun.sleep(1);
  };
  const screen = async () => {
    await Bun.sleep(10);
    await setup.flush();
    return setup.captureCharFrame();
  };
  const press = async (...keys: string[]) => {
    for (const key of keys) {
      setup.mockInput.pressKey(key);
      // A lone Esc is told apart from the start of a longer key by a short wait.
      await Bun.sleep(key === "\x1b" ? 60 : 5);
    }
    return screen();
  };
  await screen();
  return { ...setup, called, emit, screen, press, ended, endedHow: () => how };
};
const ENTER = "\r";
const DOWN = "\x1b[B";
const PAGE_DOWN = "\x1b[6~";
const ESC = "\x1b";

test("it opens on this machine's sessions, what needs the person first, with the sections at the side", async () => {
  const running = [session("ready-one"), session("busy-one", { state: "working", isTurnOver: false }), session("asking-one", { state: "needs-you" })];
  const { screen } = await openApp({ running });
  const shown = await screen();
  const at = (text: string) => {
    expect(shown).toContain(text);
    return shown.indexOf(text);
  };
  expect(at("░▒█ Talos")).toBeLessThan(at("█ NEEDS YOU 1"));
  expect([at("█ NEEDS YOU 1"), at("asking-one"), at("▒ WORKING 1"), at("busy-one"), at("█ READY 1"), at("ready-one")]).toEqual(
    [at("█ NEEDS YOU 1"), at("asking-one"), at("▒ WORKING 1"), at("busy-one"), at("█ READY 1"), at("ready-one")].toSorted((a, b) => a - b),
  );
  for (const text of ["1 Sessions", "2 Folders", "3 Machine", "atlas", "CONNECTED", "code / apps"]) at(text);
  expect(shown).not.toContain("Machines");
});

test("a narrow terminal has its sections at the bottom, and an open session has the whole screen; a resize moves them", async () => {
  const { screen, press, resize } = await openApp({ width: 50, height: 24, running: [session("fix")] });
  const narrow = (await screen()).trimEnd().split("\n");
  expect(narrow.at(-1)).toContain("1 Sessions");
  expect(narrow.join("\n")).not.toContain("░▒█ Talos");
  for (const key of ["n start", "a actions", "q quit"]) expect(narrow.join("\n")).toContain(key);
  expect(await press(ENTER)).not.toContain("2 Folders");
  resize(110, 30);
  expect(await screen()).toContain("░▒█ Talos");
});

test("sessions that can't be read yet aren't shown as none", async () => {
  const { screen } = await openApp({ connection: { follow: () => ({ stop: () => {}, ended: new Promise<void>(() => {}) }) } });
  const shown = await screen();
  expect(shown).toContain("▒ Loading");
  expect(shown).not.toContain("No sessions");
});

test("a session opens as its chat; Esc goes back, and what was typed is still there", async () => {
  const { press, mockInput, screen, called } = await openApp({ running: [session("fix")] });
  expect(await press(ENTER)).toContain("Sessions / fix");
  await mockInput.typeText("half a q2 thought");
  expect(await screen()).toContain("half a q2 thought");
  const list = await press(ESC);
  expect(list).toContain("READY");
  expect(list).not.toContain("half a");
  expect(await press(ENTER)).toContain("half a q2 thought");
  expect((await press(ENTER)).match(/half a q2 thought/g)).toHaveLength(1);
  expect(called).toEqual(["send fix half a q2 thought"]);
});

test("a message that fails after its chat was left is back in its message box", async () => {
  let fail = (_result: Result) => {};
  const send = () => new Promise<Result>((resolve) => (fail = resolve));
  const { press, mockInput } = await openApp({ running: [session("fix")], connection: { send } });
  await press(ENTER);
  await mockInput.typeText("do not lose me");
  await press(ENTER, ESC);
  fail({ ok: false, code: "link-lost", reason: "gone" });
  await Bun.sleep(5);
  expect(await press(ENTER)).toContain("do not lose me");
});

test("a message that fails once its chat is open again goes in the box that's open, and one given back does too", async () => {
  let fail = (_result: Result) => {};
  const send = () => new Promise<Result>((resolve) => (fail = resolve));
  const { press, mockInput, screen } = await openApp({ running: [session("fix")], connection: { send } });
  await press(ENTER);
  await mockInput.typeText("do not lose me");
  await press(ENTER, ESC, ENTER);
  fail({ ok: false, code: "link-lost", reason: "gone" });
  expect(await screen()).toContain("do not lose me");
  await press(ESC);
  expect(await press(ENTER)).toContain("do not lose me");
});

test("a session that ends while its chat is open goes back to the list and says so", async () => {
  const { press, emit, screen } = await openApp({ running: [session("fix")] });
  await press(ENTER);
  emit({ type: "sessions", sessions: [] });
  const shown = await screen();
  expect(shown).toContain("No sessions");
  expect(shown).toContain("fix ended");
});

test("going through folders, up again, and starting a session in one", async () => {
  const { press, called, mockInput } = await openApp({ running: [session("new-one")] });
  const folders = await press("2");
  for (const text of ["RECENT", "FOLDERS 1", "/work/code"]) expect(folders).toContain(text);
  expect(await press(DOWN, ENTER)).toContain("Folders / code");
  expect(await press(DOWN, ENTER)).toContain("Folders / code / apps");
  expect(await press(ESC)).toContain("Folders / code");
  expect(await press(ENTER)).toContain("Folders / code / apps");
  await press("\x1b[A", "\x1b[A", ENTER);
  await mockInput.typeText("nice");
  expect(await press(ENTER)).toContain("Sessions / new-one");
  expect(called).toEqual(["start /work/code/apps nice"]);
});

// Asks as `talos folders add` does.
const allowFolder = async (done: string[]) => {
  tell(folderWarning("/work/new", true));
  const reach = await askChoice("What can a session started here reach?", [{ value: "here", label: "Only this folder" }, { value: "anything", label: "Anything I can" }]);
  done.push(`reach ${reach}`);
  if (reach !== "anything") throw new Error("nothing was saved");
  const isSure = await askYesNo("Allow sessions anywhere inside /work/new?", false, { active: "Allow", inactive: "No" });
  done.push(`sure ${isSure}`);
  if (isSure) say("added new");
};

test.each([[110, 34], [60, 24], [40, 12], [30, 8]])("at %p by %p, a warning has to be read to its end before it can be answered", async (width, height) => {
  const done: string[] = [];
  const { press, mockInput } = await openApp({ width, height, machine: { changeFolder: () => allowFolder(done) } });
  await press("2", "n");
  await mockInput.typeText("x");
  let shown = await press(ENTER);
  const words = new Set<string>();
  for (let page = 0; page < 60 && !shown.includes("› Only this folder"); page += 1) {
    expect(shown).toContain("more to read");
    expect(done).toEqual([]);
    (shown.match(/[A-Za-z']{4,}/g) ?? []).forEach((word) => words.add(word));
    shown = await press(ENTER);
  }
  expect(shown).toContain("› Only this folder");
  (shown.match(/[A-Za-z']{4,}/g) ?? []).forEach((word) => words.add(word));
  for (const word of ["location", "approve", "Settings", "traffic"]) expect([...words]).toContain(word);
  // Nothing from the page behind it shows through.
  const inPanel = shown.split("\n").flatMap((line) => /│ (.*) │[^│]*$/.exec(line.trimEnd())?.[1] ?? []);
  expect(inPanel.join("\n")).not.toContain("RECENT");
  // Enter alone allows nothing.
  const refused = await press(ENTER);
  expect(done).toEqual(["reach here"]);
  expect(refused).toContain("nothing was saved");
});

test("with the warning read, the second question's default is No, and Allow has to be chosen", async () => {
  const done: string[] = [];
  const { press, mockInput } = await openApp({ machine: { changeFolder: () => allowFolder(done) } });
  await press("2", "n");
  await mockInput.typeText("x");
  let shown = await press(ENTER);
  for (let page = 0; page < 20 && shown.includes("more to read"); page += 1) shown = await press(PAGE_DOWN);
  expect(await press(DOWN, ENTER)).toContain("› No");
  expect(await press("\x1b[A", ENTER)).toContain("added new");
  expect(done).toEqual(["reach anything", "sure true"]);
});

test("closing it with a question open answers no, and asks nothing more anywhere", async () => {
  const done: string[] = [];
  const changeFolder = async () => {
    done.push(`first ${await askYesNo("First?", true)}`);
    done.push(`second ${await askText("Second", "typed", () => null)}`);
    done.push(`third ${await askYesNo("Third?", true)}`);
  };
  const { press, mockInput, renderer, ended } = await openApp({ machine: { changeFolder } });
  await press("2", "n");
  await mockInput.typeText("x");
  expect(await press(ENTER)).toContain("First?");
  renderer.destroy();
  expect(await ended).toBe("quit");
  await Bun.sleep(10);
  expect(done).toEqual(["first false", "second null", "third false"]);
});

test("a key typed into a question never reaches the chat or the list behind it", async () => {
  const openSessionMenu = async () => ((await askText("Name", "", () => null)) ? null : null);
  const { press, mockInput, endedHow } = await openApp({ running: [session("fix")], machine: { openSessionMenu } });
  await press(ENTER);
  await press("\x10");
  await mockInput.typeText("q23");
  await mockInput.pasteBracketedText(" pasted");
  expect(await press()).toContain("q23 pasted");
  const chat = await press(ESC);
  expect(chat).toContain("Sessions / fix");
  expect(chat).not.toContain("q23");
  expect(chat).not.toContain("pasted");
  expect(endedHow()).toBeNull();
});

const goToRow = async (press: (...keys: string[]) => Promise<string>, label: string) => {
  let shown = await press("3");
  for (let row = 0; row < 12 && !shown.includes(`› ${label}`); row += 1) shown = await press(DOWN);
  expect(shown).toContain(`› ${label}`);
};

test("this machine's page has its facts, with no list of others, and follows its logs until it's left", async () => {
  const { press, called } = await openApp();
  const shown = await press("3");
  for (const text of ["CONNECTED", "abc1234", "warn at 60%", "Update talos", "Stop in the background"]) expect(shown).toContain(text);
  await goToRow(press, "Session runner log");
  expect(await press(ENTER)).toContain("last line");
  expect(called).toEqual(["follow runner"]);
  expect(await press(ESC)).toContain("Update talos");
  expect(called).toEqual(["follow runner", "stop log"]);
});

test("an update names every session and loop it may end, and only leaves once Update is chosen", async () => {
  const { press, endedHow, ended } = await openApp({ running: [session("fix"), session("looping")], machine: { loopSessionIds: async () => ["looping"] } });
  await goToRow(press, "Update talos");
  const asked = await press(ENTER);
  for (const text of ["can't reopen them", "fix", "looping (has a loop)", "› Cancel"]) expect(asked).toContain(text);
  await press(ENTER);
  expect(endedHow()).toBeNull();
  await press(ENTER);
  await press("\x1b[A", ENTER);
  expect(await ended).toBe("update");
});

test("an update lists two sessions with one name apart, marks only the one with a loop, and names a lone loop by its id", () => {
  const sessions = [
    { id: "id-1", name: "website" },
    { id: "id-2", name: "website" },
  ];
  const lines = updateWarning(sessions, ["id-2", "id-gone"]).split("\n").slice(2);
  expect(lines).toEqual(["  id-gone (has a loop)", "  website", "  website (has a loop)"]);
});

test("when what's running can't be read, an update says so rather than that nothing is", async () => {
  const { press } = await openApp({ connection: { sessions: async () => Promise.reject(new Error("no answer")) } });
  await goToRow(press, "Update talos");
  const asked = await press(ENTER);
  expect(asked).toContain("couldn't check what's running");
  expect(asked).not.toContain("No sessions or loops");
});

test("stopping it in the background asks first, and what fails is said", async () => {
  const stopService = () => {
    throw new Error("the system wouldn't stop it");
  };
  const { press } = await openApp({ machine: { stopService } });
  await goToRow(press, "Stop in the background");
  expect(await press(ENTER)).toContain("› Cancel");
  expect(await press(ENTER)).not.toContain("wouldn't stop it");
  expect(await press(ENTER, "\x1b[A", ENTER)).toContain("the system wouldn't stop it");
});

test("a problem reading the folders shows, and goes once they can be read", async () => {
  let isBroken = true;
  const readFolders = async () => {
    if (isBroken) throw new Error("folders.json isn't a folder list");
    return [CODE];
  };
  const { screen, press } = await openApp({ machine: { readFolders } });
  expect(await screen()).toContain("isn't a folder list");
  isBroken = false;
  expect(await press("3")).not.toContain("isn't a folder list");
});

test("a click opens a section or a row", async () => {
  const { screen, mockMouse } = await openApp({ running: [session("fix")] });
  const click = async (text: string) => {
    const lines = (await screen()).split("\n");
    const y = lines.findIndex((line) => line.includes(text));
    await mockMouse.click(lines[y]!.indexOf(text) + 1, y);
    return screen();
  };
  expect(await click("2 Folders")).toContain("RECENT");
  expect(await click("1 Sessions")).toContain("READY 1");
  expect(await click("fix")).toContain("Sessions / fix");
});

test("q quits", async () => {
  const { press, ended } = await openApp();
  await press("q");
  expect(await ended).toBe("quit");
});
