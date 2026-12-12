// Clicks and moves through the page in a real browser, with a made-up machine
// (no real talos, no Claude). Run with `make page-tests`, which starts and
// stops the throwaway server. Each check gets a page of its own.
import { chromium, type Page } from "playwright-core";
import { LIMITS, type HandoffSettings, type LoopShown } from "../../talos-shared/src";
import type { BoardView } from "../../talos-shared/src";
import { DESKTOP, MADE_UP_ACCOUNTS, PHONE, SERVER, SESSION_COOKIE, addMadeUpBoard, adminSession, connectMachine, pairMachine, type MadeUpAnswer, type MadeUpCommand, type MadeUpRequest } from "../screenshots/made-up";

// 1200 by 300 pixels, wider than a phone.
const WIDE_PNG =
  "iVBORw0KGgoAAAANSUhEUgAABLAAAAEsCAIAAABc390HAAAF1UlEQVR42u3XMQ0AAAgEsTeJJ8QhChGMNKmC2y7VAwAAwEORAAAAwBACAABgCAEAADCEAAAAGEIAAAAMIQAAAIYQAAAAQwgAAIAhBAAAwBACAABgCAEAADCEAAAAGEIAAAAMIQAAAIYQAAAAQwgAAIAhBAAAwBACAABgCAEAADCEAAAAGEIAAAAMIQAAAIYQAAAAQwgAAGAIAQAAMIQAAAAYQgAAAAwhAAAAhhAAAABDCAAAgCEEAADAEAIAAGAIAQAAMIQAAAAYQgAAAAwhAAAAhhAAAABDCAAAgCEEAADAEAIAAGAIAQAAMIQAAAAYQgAAAAwhAAAAhhAAAABDCAAAgCEEAAAwhCoAAAAYQgAAAAwhAAAAhhAAAABDCAAAgCEEAADAEAIAAGAIAQAAMIQAAAAYQgAAAAwhAAAAhhAAAABDCAAAgCEEAADAEAIAAGAIAQAAMIQAAAAYQgAAAAwhAAAAhhAAAABDCAAAgCEEAADAEAIAAGAIAQAADCEAAACGEAAAAEMIAACAIQQAAMAQAgAAYAgBAAAwhAAAABhCAAAADCEAAACGEAAAAEMIAACAIQQAAMAQAgAAYAgBAAAwhAAAABhCAAAADCEAAACGEAAAAEMIAACAIQQAAMAQAgAAYAgBAAAwhAAAAIZQBQAAAEMIAACAIQQAAMAQAgAAYAgBAAAwhAAAABhCAAAADCEAAACGEAAAAEMIAACAIQQAAMAQAgAAYAgBAAAwhAAAABhCAAAADCEAAACGEAAAAEMIAACAIQQAAMAQAgAAYAgBAAAwhAAAABhCAAAADCEAAIAhBAAAwBACAABgCAEAADCEAAAAGEIAAAAMIQAAAIYQAAAAQwgAAIAhBAAAwBACAABgCAEAADCEAAAAGEIAAAAMIQAAAIYQAAAAQwgAAIAhBAAAwBACAABgCAEAADCEAAAAGEIAAAAMIQAAAIYQAADAEAIAAGAIAQAAMIQAAAAYQgAAAAwhAAAAhhAAAABDCAAAgCEEAADAEAIAAGAIAQAAMIQAAAAYQgAAAAwhAAAAhhAAAABDCAAAgCEEAADAEAIAAGAIAQAAMIQAAAAYQgAAAAwhAAAAhhAAAABDCAAAgCEEAAAwhAAAABhCAAAADCEAAACGEAAAAEMIAACAIQQAAMAQAgAAYAgBAAAwhAAAABhCAAAADCEAAACGEAAAAEMIAACAIQQAAMAQAgAAYAgBAAAwhAAAABhCAAAADCEAAACGEAAAAEMIAACAIQQAAMAQAgAAGEIAAAAMIQAAAIYQAAAAQwgAAIAhBAAAwBACAABgCAEAADCEAAAAGEIAAAAMIQAAAIYQAAAAQwgAAIAhBAAAwBACAABgCAEAADCEAAAAGEIAAAAMIQAAAIYQAAAAQwgAAIAhBAAAwBACAABgCAEAADCEAAAAhhAAAABDCAAAgCEEAADAEAIAAGAIAQAAMIQAAAAYQgAAAAwhAAAAhhAAAABDCAAAgCEEAADAEAIAAGAIAQAAMIQAAAAYQgAAAAwhAAAAhhAAAABDCAAAgCEEAADAEAIAAGAIAQAAMIQAAAAYQgAAAEMIAACAIQQAAMAQAgAAYAgBAAAwhAAAABhCAAAADCEAAACGEAAAAEMIAACAIQQAAMAQAgAAYAgBAAAwhAAAABhCAAAADCEAAACGEAAAAEMIAACAIQQAAMAQAgAAYAgBAAAwhAAAABhCAAAADCEAAIAhlAAAAMAQAgAAYAgBAAAwhAAAABhCAAAADCEAAACGEAAAAEMIAACAIQQAAMAQAgAAYAgBAAAwhAAAABhCAAAADCEAAACGEAAAAEMIAACAIQQAAMAQAgAAYAgBAAAwhAAAABhCAAAADCEAAACGEAAAAEMIAABgCAEAADCEAAAAGEIAAAAMIQAAAIYQAAAAQwgAAIAhBAAAwBACAABgCAEAADCEAAAAGEIAAAAMIQAAAIYQAAAAQwgAAIAhBAAAwBACAABgCAEAALhacxchEpPe+mUAAAAASUVORK5CYII=";
type ListRequest = Extract<MadeUpRequest, { type: "list-subfolders" }>;
type StartRequest = Extract<MadeUpRequest, { type: "start-session" }>;

const WAIT_MS = 5000;

const CODE_PATH = "/Users/joe/code";
const LAB = { folderName: "lab", path: "/Users/joe/lab" };
const LONG_FOLDER = "a-folder-with-a-very-long-name-that-cannot-fit-on-one-line-of-a-phone";
const FOLDERS = [{ folderName: "code", path: CODE_PATH }];
const LONG_NAMES = Array.from({ length: 1200 }, (_, index) => `item-${String(index + 1).padStart(4, "0")}`);
const TREE: Record<string, string[]> = {
  "": ["apps", "empty", "long", "src", ...Array.from({ length: 40 }, (_, index) => `x-${index + 10}`)],
  apps: ["a b%?#", "web"],
  "apps/web": ["components"],
  "apps/web/components": ["ui"],
  "apps/web/components/ui": ["deep"],
  src: ["src"],
  long: LONG_NAMES,
  "x-40": Array.from({ length: 60 }, (_, index) => `y-${index + 10}`),
};

// What the machine was asked, and how it answers: each check changes these.
let lists: ListRequest[] = [];
let started: StartRequest[] = [];
type AnswerStart = (request: StartRequest) => object | null | Promise<object | null>;
let answerStart: AnswerStart = () => null;
// When set, every list someone asks for is busy until a moment after the first. A count
// wouldn't do: in development the page asks twice, and ignores the first answer.
const BUSY_FOR_MS = 400;
let busyAtFirst: { untilMs?: number } | null = null;
let listDelayMs = 0;
let missing: string[] = [];
const keyOf = ({ place }: ListRequest) => place.subfolderPath.join("/");
const listsOf = (key: string) => lists.filter((request) => keyOf(request) === key);
const starts = () => started;

const answer: MadeUpAnswer = async (request) => {
  if (request.type === "start-session") {
    started = [...started, request];
    return answerStart(request);
  }
  lists = [...lists, request];
  const key = keyOf(request);
  if (!request.isAhead) await Bun.sleep(listDelayMs);
  if (busyAtFirst && !request.isAhead) {
    busyAtFirst.untilMs ??= Date.now() + BUSY_FOR_MS;
    if (Date.now() < busyAtFirst.untilMs) return { type: "subfolders", problem: "busy" };
  }
  if (missing.includes(key)) return { type: "subfolders", problem: "missing" };
  const { search = "", after = "" } = request;
  const names = (TREE[key] ?? []).filter((name) => name.includes(search) && name > after);
  return { type: "subfolders", names: names.slice(0, LIMITS.maxSubfoldersListed), hasMore: names.length > LIMITS.maxSubfoldersListed };
};

// Paired, but never connected, so the server doesn't know its folders.
await pairMachine("sleeping");
const atlasKey = await pairMachine("atlas");
let commands: MadeUpCommand[] = [];
let onCommand: (command: MadeUpCommand) => void = () => {};
const sentNow = () => commands.flatMap((command) => (command.type === "send-waiting-now" ? [command.messageId] : []));
const connectAtlas = () =>
  connectMachine(atlasKey, FOLDERS, [], [], answer, (command) => {
    commands.push(command);
    onCommand(command);
  });
let machine = await connectAtlas();
// Each session is an id (then its name is the id too) or an id and a name.
const reportSessions = (...sessions: (string | { sessionId: string; name: string })[]) =>
  machine.send(
    JSON.stringify({
      type: "sessions",
      sessions: sessions.map((session) => (typeof session === "string" ? { sessionId: session, name: session } : session)).map(({ sessionId, name }) => ({ sessionId, name, folderName: "code", path: `${CODE_PATH}/apps`, state: "idle", asks: {}, openOutputs: [] })),
    }),
  );
const reportFolders = (folders: object[], recentFolders: object[] = []) => machine.send(JSON.stringify({ type: "folders", folders, recentFolders }));

const CHAT_LENGTH = 300;
const chatEntry = (position: number) => {
  const entry = { entryId: `chat-${position}`, position };
  if (position % 10 === 0) return { ...entry, kind: "prompt", text: `question ${position}`, imageCount: 0 };
  if (position % 10 < 6) return { ...entry, kind: "tool", toolName: "Bash", summary: `step ${position}`, outcome: "done" };
  return { ...entry, kind: "text", text: `reply ${position}\n\n${"Some words that wrap. ".repeat((position % 4) * 20)}` };
};
const sendChat = (entries: object[]) => machine.send(JSON.stringify({ type: "session-entries", sessionId: "chat", entries }));
const VIEWPORT = '[data-slot="message-scroller-viewport"]';
const ITEM = '[data-slot="message-scroller-item"]';
const openChat = async (page: Page) => {
  reportSessions("chat");
  sendChat(Array.from({ length: CHAT_LENGTH }, (_, position) => chatEntry(position)));
  // Every frame the conversation can be seen in: how far it is from its end,
  // and how many entries are drawn.
  await page.addInitScript(`
    window.frames_ = [];
    const look = () => {
      const view = document.querySelector('${VIEWPORT}');
      const count = view?.querySelectorAll('${ITEM}').length ?? 0;
      if (count > 0 && !view.hasAttribute("data-pending-scroll")) window.frames_.push([view.scrollHeight - view.clientHeight - view.scrollTop, count]);
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  `);
  await page.goto(`${SERVER}/sessions/atlas/chat`);
  await see(page, `reply ${CHAT_LENGTH - 1}`);
  await Bun.sleep(700);
};
const gapFromEnd = (page: Page) =>
  page.evaluate(`(() => { const view = document.querySelector('${VIEWPORT}'); return view.scrollHeight - view.clientHeight - view.scrollTop; })()`) as Promise<number>;
const drawnEntries = (page: Page) => page.locator(`${VIEWPORT} ${ITEM}`).count();
const middleEntry = (page: Page) =>
  page.evaluate(`(() => {
    const box = document.querySelector('${VIEWPORT}').getBoundingClientRect();
    const middle = box.top + box.height / 2;
    const item = [...document.querySelectorAll('${ITEM}')].find((one) => one.getBoundingClientRect().bottom > middle);
    item.id ||= "middle-" + Math.random().toString(36).slice(2);
    return item.id;
  })()`) as Promise<string>;
const topOf = (page: Page, id: string) => page.evaluate(`document.getElementById("${id}").getBoundingClientRect().top`) as Promise<number>;
const scrollToTop = (page: Page) => page.mouse.wheel(0, -100_000);

const browser = await chromium.launch();
const waitUntil = async (isDone: () => boolean | Promise<boolean>, what: string) => {
  const giveUpAt = Date.now() + WAIT_MS;
  while (!(await isDone())) {
    if (Date.now() > giveUpAt) throw new Error(`timed out waiting for ${what}`);
    await Bun.sleep(25);
  }
};
const expectEqual = (actual: unknown, expected: unknown, what: string) => {
  if (!Bun.deepEquals(actual, expected)) throw new Error(`${what}: got ${JSON.stringify(actual)}, not ${JSON.stringify(expected)}`);
};
const pathOf = (page: Page) => new URL(page.url()).pathname;
const atPath = (page: Page, path: string) => waitUntil(() => pathOf(page) === path, `the address ${path}, not ${pathOf(page)}`);
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const row = (page: Page, name: string) => page.getByRole("link", { name, exact: true });
const see = (page: Page, text: string) => page.getByText(text, { exact: true }).first().waitFor({ timeout: WAIT_MS });
const focusedLabel = (page: Page) => page.evaluate("document.activeElement?.getAttribute('aria-label') ?? (document.activeElement?.matches('button') ? document.activeElement.textContent : null)");

type Check = { name: string; path: string; isPhone?: boolean; run: (page: Page) => Promise<void> };

// Each board check gets a made-up board of its own, and reads it back as the server keeps it.
let boardCount = 0;
const freshBoard = async (): Promise<string> => {
  boardCount += 1;
  const boardName = `board-${boardCount}`;
  await addMadeUpBoard(boardName);
  return boardName;
};
const readBoard = async (boardName: string): Promise<BoardView> =>
  (await fetch(`${SERVER}/api/boards/${boardName}`, { headers: { Cookie: `${SESSION_COOKIE}=${adminSession}` } })).json() as Promise<BoardView>;
const taskIn = async (boardName: string, taskId: string) => (await readBoard(boardName)).tasks.find((task) => task.id === taskId)!;
const dialog = (page: Page) => page.getByRole("dialog");
// Past the Accept's own reload, so the held answer comes last.
const LATE_ANSWER_MS = 1500;
const BOARD_CHECKS: Check[] = [
  ...[false, true].map((isPhone) => ({
    name: `a board shows its steps and their tasks, and a task opens on its own page${isPhone ? " (phone)" : ""}`,
    path: "/boards",
    isPhone,
    run: async (page: Page) => {
      const boardName = await freshBoard();
      await page.reload();
      await row(page, boardName).click();
      await atPath(page, `/boards/${boardName}`);
      await page.getByRole("region", { name: "approve" }).getByRole("link", { name: "Refund for Jo's broken kettle", exact: true }).waitFor();
      const steps = await page.locator("section[aria-label]").evaluateAll((sections) => sections.map((section) => section.getAttribute("aria-label")));
      expectEqual(steps, ["Questions", "sort", "draft", "check", "approve", "send", "Done", "Managers"], "the sections");
      await page.getByRole("region", { name: "send" }).getByText("Held").waitFor();
      await row(page, "Refund for Jo's broken kettle").click();
      await atPath(page, `/boards/${boardName}/T2`);
      await see(page, "dropped the date");
      if (isPhone) await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Boards" }).waitFor();
    },
  })),
  {
    name: "a go-ahead asks first, and Cancel sends nothing",
    path: "/boards",
    run: async (page) => {
      const boardName = await freshBoard();
      await page.goto(`${SERVER}/boards/${boardName}/T2`);
      await button(page, "Go ahead").click();
      await dialog(page).getByText("Refund for Jo's broken kettle").waitFor();
      await dialog(page).getByRole("button", { name: "Cancel" }).click();
      await dialog(page).waitFor({ state: "detached" });
      expectEqual((await taskIn(boardName, "T2")).step, "approve", "after Cancel");
      await button(page, "Go ahead").click();
      await dialog(page).getByRole("button", { name: "Go ahead" }).click();
      await dialog(page).waitFor({ state: "detached" });
      await button(page, "Go ahead").waitFor({ state: "detached" });
      expectEqual((await taskIn(boardName, "T2")).step, "send", "after the go-ahead");
    },
  },
  {
    name: "a release asks first, and why",
    path: "/boards",
    isPhone: true,
    run: async (page) => {
      const boardName = await freshBoard();
      await page.goto(`${SERVER}/boards/${boardName}/T3`);
      await button(page, "Release").click();
      const release = dialog(page).getByRole("button", { name: "Release" });
      expectEqual(await release.isDisabled(), true, "Release before a reason");
      expectEqual((await taskIn(boardName, "T3")).heldBecause !== undefined, true, "held while asking");
      await dialog(page).getByLabel("Why").fill("emptied the mailbox");
      await release.click();
      await dialog(page).waitFor({ state: "detached" });
      await button(page, "Release").waitFor({ state: "detached" });
      const task = await taskIn(boardName, "T3");
      expectEqual([task.heldBecause, task.notes.at(-1)?.text], [undefined, "emptied the mailbox"], "after the release");
    },
  },
  {
    name: "accepting the suggestion asks first and adds it; rejecting asks why first",
    path: "/boards",
    run: async (page) => {
      const accepted = await freshBoard();
      await page.goto(`${SERVER}/boards/${accepted}`);
      await see(page, "Never promise a date; say when we'll write again instead.");
      await button(page, "Accept").click();
      await dialog(page).getByText("Never promise a date; say when we'll write again instead.").waitFor();
      await dialog(page).getByRole("button", { name: "Cancel" }).click();
      await dialog(page).waitFor({ state: "detached" });
      expectEqual((await readBoard(accepted)).suggestion !== undefined, true, "after Cancel");
      await button(page, "Accept").click();
      await dialog(page).getByRole("button", { name: "Accept" }).click();
      await dialog(page).waitFor({ state: "detached" });
      await button(page, "Accept").waitFor({ state: "detached" });
      expectEqual((await readBoard(accepted)).suggestion, undefined, "after Accept");
      const rejected = await freshBoard();
      await page.goto(`${SERVER}/boards/${rejected}`);
      await button(page, "Reject").click();
      await dialog(page).getByLabel("Why").fill("dates are fine when we know them");
      await dialog(page).getByRole("button", { name: "Reject" }).click();
      await dialog(page).waitFor({ state: "detached" });
      await button(page, "Accept").waitFor({ state: "detached" });
      expectEqual((await readBoard(rejected)).suggestion, undefined, "after Reject");
    },
  },
  {
    name: "a refused Accept says why, in its dialog",
    path: "/boards",
    run: async (page) => {
      const boardName = await freshBoard();
      await page.goto(`${SERVER}/boards/${boardName}`);
      await button(page, "Accept").click();
      // Decided elsewhere while the dialog was open.
      const rejectedElsewhere = await page.evaluate(
        `fetch("/api/boards/${boardName}").then((response) => response.json()).then(({ suggestion }) => fetch("/api/boards/${boardName}/suggestion/reject", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ atIso: suggestion.atIso, change: suggestion.change, why: "decided in another tab" }) })).then((response) => response.ok)`,
      );
      expectEqual(rejectedElsewhere, true, "rejected in another tab");
      await dialog(page).getByRole("button", { name: "Accept" }).click();
      expectEqual(await dialog(page).getByRole("alert").textContent(), "no suggestion is waiting", "the refusal");
      expectEqual(await dialog(page).getByRole("button", { name: "Accept" }).isEnabled(), true, "Accept after the refusal");
    },
  },
  {
    name: "a refresh that answers late doesn't bring back the old board",
    path: "/boards",
    run: async (page) => {
      const boardName = await freshBoard();
      await page.goto(`${SERVER}/boards/${boardName}`);
      await button(page, "Accept").waitFor();
      // The next load of the board answers with what it read, but only after the Accept's own reload.
      let isHoldingNext = true;
      await page.route(`**/api/boards/${boardName}`, async (route) => {
        const response = await route.fetch();
        if (isHoldingNext) {
          isHoldingNext = false;
          await Bun.sleep(LATE_ANSWER_MS);
        }
        await route.fulfill({ response });
      });
      await page.evaluate("dispatchEvent(new Event('focus'))");
      await button(page, "Accept").click();
      await dialog(page).getByRole("button", { name: "Accept" }).click();
      await dialog(page).waitFor({ state: "detached" });
      await button(page, "Accept").waitFor({ state: "detached" });
      await Bun.sleep(LATE_ANSWER_MS);
      expectEqual(await button(page, "Accept").count(), 0, "Accept buttons after the late answer");
    },
  },
  {
    name: "a board that doesn't load says so, and shows once it does; the managers failing doesn't hide it",
    path: "/boards",
    run: async (page) => {
      const boardName = await freshBoard();
      await page.route("**/api/managers", (route) => route.fulfill({ status: 500 }));
      await page.route(`**/api/boards/${boardName}`, (route) => route.fulfill({ status: 500 }));
      await page.goto(`${SERVER}/boards/${boardName}`);
      await see(page, "Couldn't load the board");
      await page.unroute(`**/api/boards/${boardName}`);
      await page.getByRole("region", { name: "approve" }).waitFor({ timeout: WAIT_MS * 2 });
      expectEqual(await page.getByRole("region", { name: "Managers" }).count(), 0, "the Managers section");
    },
  },
  {
    name: "a question that blocks shipping asks before its answer is sent",
    path: "/boards",
    run: async (page) => {
      const boardName = await freshBoard();
      await page.goto(`${SERVER}/boards/${boardName}`);
      await page.getByLabel("Jo's kettle is past its warranty by a week. Refund in full anyway?").fill("Yes");
      await page.keyboard.press("Enter");
      await dialog(page).getByText("Yes", { exact: true }).waitFor();
      expectEqual((await readBoard(boardName)).questions.map((question) => question.id), ["q1", "q2"], "the open questions while asking");
      await dialog(page).getByRole("button", { name: "Send" }).click();
      await dialog(page).waitFor({ state: "detached" });
      expectEqual((await readBoard(boardName)).questions.map((question) => question.id), ["q2"], "the open questions after Send");
    },
  },
  {
    name: "a question is answered on the board, and leaves it",
    path: "/boards",
    isPhone: true,
    run: async (page) => {
      const boardName = await freshBoard();
      await page.goto(`${SERVER}/boards/${boardName}`);
      await page.getByText("Blocks shipping").waitFor();
      await page.getByLabel("Copy Acme's account manager on the reply?").fill("Yes, copy them");
      await button(page, "Answer q2").click();
      await page.getByText("Copy Acme's account manager on the reply?").waitFor({ state: "detached" });
      expectEqual((await readBoard(boardName)).questions.map((question) => question.id), ["q1"], "the open questions");
    },
  },
  {
    name: "a person's requirement is ticked after a confirm",
    path: "/boards",
    run: async (page) => {
      const boardName = await freshBoard();
      await page.goto(`${SERVER}/boards/${boardName}/T7`);
      await button(page, "Tick R1").click();
      await dialog(page).getByText("The prices match Globex's contract").waitFor();
      await dialog(page).getByRole("button", { name: "Tick" }).click();
      await dialog(page).waitFor({ state: "detached" });
      const task = await taskIn(boardName, "T7");
      expectEqual([task.requirements.find((requirement) => requirement.id === "R1")?.isTicked, task.step], [true, "approve"], "after the tick");
    },
  },
];
const CHECKS: Check[] = [
  {
    name: "clicking down, then back, forward, a column above and the breadcrumbs, with the focus following",
    path: "/folders",
    run: async (page) => {
      await row(page, "code").click();
      await atPath(page, "/folders/atlas/code");
      await row(page, "apps").click();
      await waitUntil(async () => (await focusedLabel(page)) === "apps", "the focus on the open folder");
      await row(page, "web").click();
      await row(page, "components").waitFor();
      await page.goBack();
      await atPath(page, "/folders/atlas/code/apps");
      await row(page, "web").waitFor();
      await page.goForward();
      await atPath(page, "/folders/atlas/code/apps/web");
      // Each column keeps its pick, and picking one above closes the columns after it.
      expectEqual(await page.locator("[data-slot=folder-column] a[aria-current]").evaluateAll((links) => links.map((link) => [link.textContent, link.getAttribute("aria-current")])), [["code", "true"], ["apps", "true"], ["web", "page"]], "the picked rows");
      await row(page, "apps").click();
      await atPath(page, "/folders/atlas/code/apps");
      await row(page, "components").waitFor({ state: "detached" });
      await button(page, "atlas / code").click();
      await atPath(page, "/folders/atlas/code");
      await page.getByRole("navigation", { name: "breadcrumb" }).getByRole("button", { name: "Folders" }).click();
      await atPath(page, "/folders");
      await waitUntil(async () => (await focusedLabel(page)) === "Folders", "the focus on Folders");
    },
  },
  {
    name: "a double-click opens one folder, from the table and from a list",
    path: "/folders",
    run: async (page) => {
      await waitUntil(() => listsOf("").length > 0, "the list, ahead");
      await Bun.sleep(300);
      await row(page, "code").dblclick();
      await row(page, "apps").waitFor();
      await waitUntil(() => listsOf("apps").length > 0, "the next layer, ahead");
      await Bun.sleep(300);
      expectEqual(pathOf(page), "/folders/atlas/code", "after the table");
      await row(page, "apps").dblclick();
      await row(page, "web").waitFor();
      await Bun.sleep(300);
      expectEqual(pathOf(page), "/folders/atlas/code/apps", "after the list");
    },
  },
  ...[false, true].map((isPhone) => ({
    name: `recent folders are a tab of Folders, with their whole paths, and open with one click${isPhone ? " (phone)" : ""}`,
    path: "/folders",
    isPhone,
    run: async (page: Page) => {
      const tab = page.getByRole("tab", { name: "Recent" });
      await page.getByRole("list", { name: "atlas" }).waitFor();
      expectEqual(await tab.count(), 0, "a tab with nothing recent");
      reportFolders(FOLDERS, [
        { path: `${CODE_PATH}/apps/web`, startedAtMs: 2 },
        { path: "/removed", startedAtMs: 1 },
      ]);
      await tab.click();
      const recent = page.getByRole("list", { name: "Recent" });
      await recent.waitFor();
      expectEqual(await recent.getByRole("link").count(), 1, "recent folders shown");
      expectEqual(await recent.getByText(`atlas: ${CODE_PATH}/apps/web`).count(), 1, "its machine and whole path");
      expectEqual(await page.getByRole("list", { name: "atlas" }).isVisible(), false, "the folders, behind the other tab");
      await recent.getByRole("link").click();
      await atPath(page, "/folders/atlas/code/apps/web");
      await page.getByRole("list", { name: "atlas" }).or(row(page, "web")).first().waitFor();
      reportFolders(FOLDERS);
    },
  })),
  {
    name: "a new column opens at its top, and the one it was picked in stays where it was",
    path: "/folders/atlas/code",
    isPhone: true,
    run: async (page) => {
      // The breadcrumb's last step is a link too, so only a column's rows.
      const columnScroll = (name: string) => page.locator("[data-slot=folder-column]").getByRole("link", { name, exact: true }).evaluate((link) => link.closest("[data-slot=folder-column]")!.scrollTop);
      await waitUntil(() => listsOf("x-40").length > 0, "the list, ahead");
      await Bun.sleep(300);
      await row(page, "x-40").scrollIntoViewIfNeeded();
      const scrolled = await columnScroll("x-40");
      expectEqual(scrolled > 500, true, "scrolled down first");
      await row(page, "x-40").click();
      await row(page, "y-10").waitFor();
      expectEqual([await columnScroll("y-10"), await columnScroll("x-40")], [0, scrolled], "scrolled in the new column, and in the one above");
    },
  },
  {
    name: "a busy list is asked for again, even while sessions keep reporting",
    path: "/machines",
    run: async (page) => {
      const reports = setInterval(() => reportSessions(), 200);
      try {
        busyAtFirst = {};
        await page.goto(`${SERVER}/folders/atlas/code/apps`);
        await row(page, "web").waitFor({ timeout: 4000 });
      } finally {
        clearInterval(reports);
      }
    },
  },
  {
    name: "a machine that's off and hasn't said what its folders are is offline, not loading",
    path: "/folders/sleeping/code",
    run: async (page) => {
      await see(page, "Offline");
      expectEqual(await button(page, "Refresh").isDisabled(), true, "refresh is there, and off");
    },
  },
  ...[false, true].map((isPhone) => ({
    name: `a machine's accounts show their usage and the one in use, a session its account, and a machine without accounts nothing${isPhone ? " (phone)" : ""}`,
    path: "/machines",
    isPhone,
    run: async (page: Page) => {
      const session = { folderName: "code", path: `${CODE_PATH}/apps`, state: "idle", asks: {}, openOutputs: [] };
      machine.send(JSON.stringify({ type: "accounts", accounts: MADE_UP_ACCOUNTS }));
      machine.send(JSON.stringify({ type: "sessions", sessions: [{ ...session, sessionId: "on-work", name: "on-work", account: "work" }, { ...session, sessionId: "plain", name: "plain" }] }));
      try {
        const accounts = page.getByRole("region", { name: "atlas accounts" });
        await accounts.waitFor();
        expectEqual(await accounts.getByRole("progressbar", { name: "personal five-hour" }).getAttribute("aria-valuetext"), "82%", "personal's 5-hour usage");
        expectEqual(await accounts.getByText("82%").isVisible(), true, "the percent in words");
        const inUse = accounts.getByText("In use", { exact: true });
        expectEqual(await inUse.count(), 1, "accounts in use");
        expectEqual(await inUse.locator("xpath=../..").locator("bdi").textContent(), "personal", "the one in use");
        await accounts.getByText("Held", { exact: true }).waitFor();
        await accounts.getByText("Login refused", { exact: true }).waitFor();
        await accounts.getByText("Usage not read", { exact: true }).waitFor();
        await page.getByRole("listitem").filter({ hasText: "sleeping" }).waitFor();
        expectEqual(await page.getByRole("region", { name: "sleeping accounts" }).count(), 0, "accounts shown for a machine without any");
        await page.goto(`${SERVER}/sessions`);
        await row(page, "plain").waitFor();
        expectEqual(await page.getByLabel(/^Account /).evaluateAll((tags) => tags.map((tag) => tag.getAttribute("aria-label"))), ["Account work"], "account tags in the list");
        await row(page, "on-work").click();
        await atPath(page, "/sessions/atlas/on-work");
        await page.getByLabel("Account work", { exact: true }).waitFor();
      } finally {
        machine.send(JSON.stringify({ type: "accounts", accounts: { accounts: [], current: null, reason: "none", rules: null } }));
      }
    },
  })),
  {
    name: "a removed folder's page takes the focus it had, and so does a step chosen in the phone's menu",
    path: "/folders/atlas/code/apps",
    isPhone: true,
    run: async (page) => {
      await row(page, "web").focus();
      reportFolders([]);
      await see(page, "No such folder");
      await waitUntil(async () => (await focusedLabel(page)) === "apps", "the focus after it's removed");
      reportFolders(FOLDERS);
      await row(page, "web").waitFor();
      await button(page, "Folders above").focus();
      await page.keyboard.press("Enter");
      await page.getByRole("menuitem", { name: "Folders" }).waitFor();
      await page.keyboard.press("Escape");
      await waitUntil(async () => (await focusedLabel(page)) === "Folders above", "the focus back on the menu's button");
      await page.keyboard.press("Enter");
      await page.getByRole("menuitem", { name: "Folders" }).focus();
      await page.keyboard.press("Enter");
      await atPath(page, "/folders");
      await waitUntil(async () => (await focusedLabel(page)) === "Folders", "the focus on Folders");
    },
  },
  {
    name: "refresh, Show more and closing the dialog keep the focus",
    path: "/folders/atlas/code/long",
    run: async (page) => {
      await row(page, "item-0500").waitFor();
      await waitUntil(() => button(page, "Refresh").isEnabled(), "refresh to be on");
      listDelayMs = 400;
      await button(page, "Refresh").focus();
      await page.keyboard.press("Enter");
      await waitUntil(() => button(page, "Refresh").isDisabled(), "refresh to be off while it loads");
      const asked = listsOf("long").length;
      await page.keyboard.press("Enter");
      await waitUntil(() => button(page, "Refresh").isEnabled(), "refresh to be on again");
      expectEqual(listsOf("long").length, asked, "presses while it loads");
      expectEqual(await focusedLabel(page), "Refresh", "the focus after a refresh");

      await button(page, "Show more").focus();
      await page.keyboard.press("Enter");
      await row(page, "item-1000").waitFor();
      expectEqual(await page.evaluate("document.activeElement.textContent"), "Show more", "the focus after Show more");
      await page.keyboard.press("Enter");
      await row(page, "item-1200").waitFor();
      await waitUntil(async () => (await focusedLabel(page)) === "long", "the focus once Show more has gone");

      await button(page, "Start a session").focus();
      await page.keyboard.press("Enter");
      await page.getByRole("dialog").waitFor();
      await page.keyboard.press("Escape");
      await waitUntil(async () => (await focusedLabel(page)) === "Start a session", "the focus after the dialog");
    },
  },
  {
    name: "the focus is never lost when what had it goes or turns off",
    path: "/folders/atlas/code/apps",
    run: async (page) => {
      const onArea = (what: string) => waitUntil(async () => (await focusedLabel(page)) === "apps", `the focus after ${what}`);
      const refresh = button(page, "Refresh");
      await row(page, "web").waitFor();
      await waitUntil(() => refresh.isEnabled(), "refresh to be on");

      // Sends the click straight to Refresh: a real one would take the focus off
      // the row before the update removes it.
      const apps = TREE.apps!;
      try {
        await row(page, "web").focus();
        TREE.apps = apps.filter((name) => name !== "web");
        await refresh.dispatchEvent("click");
        await onArea("its row went");
      } finally {
        TREE.apps = apps;
      }

      await waitUntil(() => refresh.isEnabled(), "refresh to be on again");
      await refresh.focus();
      machine.close();
      await see(page, "Offline");
      await onArea("refresh turned off");

      // Escape closes the dialog after + turns off.
      machine = await connectAtlas();
      await waitUntil(() => button(page, "Start a session").isEnabled(), "+ to be on");
      await button(page, "Start a session").click();
      await page.getByRole("dialog").waitFor();
      machine.close();
      await waitUntil(async () => (await page.getByText("Offline", { exact: true }).count()) > 0, "the machine to be offline");
      await page.keyboard.press("Escape");
      await onArea("the dialog closed with + off");
      machine = await connectAtlas();

      // Start, pressed from the keyboard: it keeps the focus, so Enter tries again.
      answerStart = async () => {
        await Bun.sleep(300);
        return { type: "start-failed", problem: "slow" };
      };
      await waitUntil(() => button(page, "Start a session").isEnabled(), "+ to be on again");
      await button(page, "Start a session").click();
      await button(page, "Start").focus();
      await page.keyboard.press("Enter");
      await button(page, "Starting").waitFor();
      await page.keyboard.press("Enter");
      await see(page, "Disk not answering");
      expectEqual([starts().length, await focusedLabel(page)], [1, "Start"], "starts sent, and the focus after it failed");
      await page.keyboard.press("Enter");
      await waitUntil(() => starts().length === 2, "the second try");
      await see(page, "Disk not answering");

      // Dismiss, which goes with its error.
      await page.keyboard.press("Enter");
      await button(page, "Starting").waitFor();
      await page.keyboard.press("Escape");
      await button(page, "Dismiss").focus();
      await page.keyboard.press("Enter");
      await onArea("Dismiss");
    },
  },
  {
    name: "a machine that reconnects during Show more has its list asked for again",
    path: "/folders/atlas/code/long",
    run: async (page) => {
      await row(page, "item-0500").waitFor();
      await waitUntil(() => button(page, "Show more").isEnabled(), "Show more to be on");
      listDelayMs = 3000;
      await button(page, "Show more").click();
      await waitUntil(() => listsOf("long").some(({ after }) => after !== undefined), "Show more to be asked for");
      machine.close();
      await see(page, "Offline");
      listDelayMs = 0;
      machine = await connectAtlas();
      await waitUntil(() => button(page, "Show more").isEnabled(), "Show more to be on again");
      await button(page, "Show more").click();
      await row(page, "item-1000").waitFor();
    },
  },
  {
    name: "signing out while the page is disconnected clears it, but being offline doesn't",
    path: "/folders/atlas/code/apps",
    run: async (page) => {
      await row(page, "web").waitFor();
      // Close the socket before going offline: afterwards, the close could wait
      // for an answer that can't come. The page tries again 2 seconds later.
      await page.evaluate("window.pageSockets.forEach((socket) => socket.close())");
      await see(page, "Reconnecting");
      await page.context().setOffline(true);
      await Bun.sleep(3000);
      expectEqual(await row(page, "web").count(), 1, "rows while it's only offline");
      await page.context().clearCookies();
      await page.context().setOffline(false);
      await page.getByRole("link", { name: /GitHub/ }).or(page.getByRole("button", { name: /GitHub/ })).waitFor({ timeout: 10_000 });
      expectEqual(await row(page, "web").count(), 0, "rows after signing out");
    },
  },
  {
    name: "loading, results and problems are each announced",
    path: "/folders/atlas/code/apps",
    run: async (page) => {
      const inArea = page.getByRole("region", { name: "apps" });
      await waitUntil(async () => (await inArea.getByRole("status").first().textContent()) === "2 folders", "the count");
      expectEqual(await page.locator("[aria-busy=true]").count(), 0, "busy areas");
      missing = ["apps"];
      await button(page, "Refresh").click();
      await inArea.getByRole("alert").filter({ hasText: "No such folder" }).waitFor();
    },
  },
  {
    name: "a reload or a link opens a deep folder without taking the focus, and odd names work",
    path: "/folders/atlas/code/apps",
    run: async (page) => {
      await row(page, "a b%?#").waitFor();
      expectEqual(await focusedLabel(page), null, "the focus on the first page");
      await row(page, "a b%?#").click();
      await atPath(page, "/folders/atlas/code/apps/a%20b%25%3F%23");
      await page.reload();
      await see(page, "No subfolders");
      expectEqual(listsOf("apps/a b%?#").length > 0, true, "asked for by its real name");
      expectEqual((await page.goto(`${SERVER}/folders/atlas/code/%ff`))?.status(), 200, "a badly encoded address's status");
      await see(page, "No such folder");
    },
  },
  {
    name: "two steps with one name are both there",
    path: "/folders/atlas/code/src/src",
    run: async (page) => {
      await see(page, "No subfolders");
      const trail = page.getByRole("navigation", { name: "breadcrumb" });
      expectEqual(await trail.getByText("src", { exact: true }).count(), 2, "steps called src");
      await trail.getByRole("button", { name: "src" }).click();
      await atPath(page, "/folders/atlas/code/src");
    },
  },
  {
    name: "a folder added inside another is only in its parent's column, with its mark, and its own address shows the chain",
    path: "/folders",
    run: async (page) => {
      const web = { folderName: "web", path: `${CODE_PATH}/apps/web` };
      try {
        reportFolders([...FOLDERS, web]);
        await page.goto(`${SERVER}/folders/atlas/web`);
        await row(page, "components").waitFor();
        const picked = await page.locator("[data-slot=folder-column] a[aria-current]").evaluateAll((links) => links.map((link) => [link.textContent, link.getAttribute("aria-current")]));
        expectEqual(picked, [["code", "true"], ["apps", "true"], ["web", "page"]], "the chain from code");
        expectEqual(await row(page, "web").getAttribute("aria-description"), "Added folder", "the mark's name");
        expectEqual(await page.getByRole("list", { name: "atlas" }).getByRole("link").count(), 1, "folders in the first column");
        await button(page, "Rename web").waitFor();
        await row(page, "components").click();
        await atPath(page, "/folders/atlas/code/apps/web/components");
        expectEqual(await button(page, "Rename web").count(), 0, "rename on a subfolder");
        // Started in web itself, so it keeps web's settings.
        answerStart = () => ({ type: "start-failed", problem: "slow" });
        await button(page, "Start a session").click();
        await button(page, "Start").click();
        await see(page, "Disk not answering");
        expectEqual(starts().map(({ place }) => [place.folderName, place.subfolderPath]), [["web", ["components"]]], "where it started");
      } finally {
        reportFolders(FOLDERS);
      }
    },
  },
  ...[false, true].map((isPhone) => ({
    name: `a chain longer than fits shows its newest columns, and the pager moves back and forth${isPhone ? " (phone)" : ""}`,
    path: isPhone ? "/folders/atlas/code/apps" : "/folders/atlas/code/apps/web/components/ui",
    isPhone,
    run: async (page: Page) => {
      const newest = isPhone ? "web" : "deep";
      await row(page, newest).waitFor();
      expectEqual(await page.getByRole("list", { name: "atlas" }).count(), 0, "the first column, shifted out");
      expectEqual(await button(page, "Columns after").isDisabled(), true, "after, at the newest");
      await button(page, "Columns before").click();
      await page.getByRole("list", { name: "atlas" }).waitFor();
      expectEqual(await row(page, newest).count(), 0, "the newest column, shifted out");
      expectEqual(await button(page, "Columns before").isDisabled(), true, "before, at the first");
      await button(page, "Columns after").click();
      await row(page, newest).waitFor();
      // Picking in a column shows the newest again.
      await button(page, "Columns before").click();
      await row(page, isPhone ? "code" : "apps").click();
      await atPath(page, isPhone ? "/folders/atlas/code" : "/folders/atlas/code/apps");
      expectEqual(await button(page, "Columns before").count(), 0, "a pager once it all fits");
    },
  })),
  {
    name: "on a phone, the folders above are in a menu, and the bottom bar goes to another page",
    path: "/folders/atlas/code/apps/web",
    isPhone: true,
    run: async (page) => {
      await row(page, "components").waitFor();
      await button(page, "Folders above").click();
      await page.getByRole("menuitem", { name: "apps" }).click();
      await atPath(page, "/folders/atlas/code/apps");
      await row(page, "Sessions").click();
      await atPath(page, "/sessions");
    },
  },
  {
    name: "one layer is loaded ahead and no further, and what's loaded shows at once",
    path: "/folders",
    run: async (page) => {
      await waitUntil(() => listsOf("").length === 1, "the folder's list, ahead");
      await Bun.sleep(500);
      expectEqual(lists.map((request) => [keyOf(request), request.isAhead]), [["", true]], "asked for from the table");
      listDelayMs = 3000;
      await row(page, "code").click();
      await row(page, "apps").waitFor({ timeout: 1000 });
      expectEqual(await button(page, "Refresh").isDisabled(), true, "refresh while the list is updated");
      await waitUntil(() => listsOf("src").length === 1, "the next layer, ahead");
      await Bun.sleep(500);
      expectEqual(listsOf("apps/web").length, 0, "lists two layers ahead");
    },
  },
  {
    name: "refresh asks again, and a folder that's gone forgets its old list",
    path: "/folders/atlas/code/apps",
    run: async (page) => {
      await row(page, "web").waitFor();
      await waitUntil(() => button(page, "Refresh").isEnabled(), "refresh to be on");
      missing = ["apps"];
      const before = listsOf("apps").length;
      await button(page, "Refresh").click();
      await see(page, "No such folder");
      expectEqual(listsOf("apps").length, before + 1, "asked again");
      expectEqual(await row(page, "web").count(), 0, "old rows");
      expectEqual(await button(page, "Start a session").isDisabled(), true, "+ for a missing folder");
      expectEqual(await button(page, "Refresh").isEnabled(), true, "refresh for a missing folder");
    },
  },
  {
    name: "a long list has a search box and Show more, for its searches too",
    path: "/folders/atlas/code/long",
    run: async (page) => {
      const count = () => page.getByRole("list", { name: "long", exact: true }).getByRole("listitem").count();
      await row(page, "item-0500").waitFor();
      expectEqual(await count(), 500, "names at first");
      await button(page, "Show more").click();
      await waitUntil(async () => (await count()) === 1000, "the next 500");
      await button(page, "Show more").click();
      await waitUntil(async () => (await count()) === 1200, "the rest");
      expectEqual(await button(page, "Show more").count(), 0, "Show more at the end");
      const search = page.getByRole("searchbox", { name: "Search" });
      await search.fill("item-11");
      await waitUntil(async () => (await count()) === 100, "the names found");
      await search.fill("item-0");
      await waitUntil(async () => (await count()) === 500, "the first names found");
      await button(page, "Show more").click();
      await waitUntil(async () => (await count()) === 999, "the rest of the names found");
      await search.fill("nothing-like-it");
      await see(page, "No matches");
      expectEqual(await search.isVisible(), true, "the search box with no matches");
      expectEqual(pathOf(page), "/folders/atlas/code/long", "the address after a search");
    },
  },
  {
    name: "going back, clearing a search and reconnecting keep what Show more added; refresh starts again",
    path: "/folders/atlas/code/long",
    run: async (page) => {
      const count = () => page.getByRole("list", { name: "long", exact: true }).getByRole("listitem").count();
      const settled = (asks: number) => waitUntil(() => listsOf("long").filter(({ isAhead, search }) => !isAhead && !search).length > asks, "the update");
      const asked = () => listsOf("long").filter(({ isAhead, search }) => !isAhead && !search).length;
      await row(page, "item-0500").waitFor();
      await button(page, "Show more").click();
      await waitUntil(async () => (await count()) === 1000, "the next 500");
      const beforeBack = asked();
      await row(page, "item-0001").click();
      await see(page, "No subfolders");
      await page.goBack();
      await settled(beforeBack);
      await Bun.sleep(500);
      expectEqual(await count(), 1000, "names after Back");
      const beforeReconnect = asked();
      await page.evaluate("window.pageSockets.forEach((socket) => socket.close())");
      await settled(beforeReconnect);
      await Bun.sleep(500);
      expectEqual(await count(), 1000, "names after reconnecting");
      const search = page.getByRole("searchbox", { name: "Search" });
      await search.fill("item-11");
      await waitUntil(async () => (await count()) === 100, "the names found");
      const beforeClear = asked();
      await search.fill("");
      await settled(beforeClear);
      await Bun.sleep(500);
      expectEqual(await count(), 1000, "names after clearing the search");
      await waitUntil(() => button(page, "Refresh").isEnabled(), "refresh to be on");
      await button(page, "Refresh").click();
      await waitUntil(async () => (await count()) === 500, "the first 500 again");
    },
  },
  {
    name: "the search box stays, with the focus, after enough searches to push the whole list out of memory",
    path: "/folders/atlas/code/long",
    run: async (page) => {
      const search = page.getByRole("searchbox", { name: "Search" });
      await search.waitFor();
      listDelayMs = 200;
      // Each search's names are loaded ahead too, up to 40 of them. Not "00":
      // those may have been already, from the whole list.
      for (const text of ["10", "01", "02", "03", "04", "05", "06", "07", "08", "09"]) {
        await search.fill(`item-${text}`);
        const loadedBefore = lists.length;
        await waitUntil(() => lists.length > loadedBefore + 30, `loading ahead for ${text}`);
        await Bun.sleep(400);
      }
      await search.focus();
      await search.fill("");
      await Bun.sleep(400);
      expectEqual(await focusedLabel(page), "Search", "the focus");
    },
  },
  {
    name: "a double tap starts once; the dialog stays, then its button goes to the session",
    path: "/folders/atlas/code/apps",
    run: async (page) => {
      let startedId = "";
      answerStart = async ({ sessionId, name }) => {
        startedId = sessionId;
        await Bun.sleep(600);
        setTimeout(() => reportSessions({ sessionId, name }), 600);
        return { type: "session-started", sessionId };
      };
      await button(page, "Start a session").click();
      expectEqual((await page.getByTestId("start-place").textContent())?.trim(), "atlas / code / apps", "the place shown");
      await page.getByLabel("Session name").press("Enter");
      await page.getByLabel("Session name").press("Enter").catch(() => {});
      await button(page, "Starting").click({ force: true, clickCount: 2 });
      await button(page, "apps").last().waitFor({ timeout: WAIT_MS });
      expectEqual(starts().length, 1, "starts sent");
      expectEqual(pathOf(page), "/folders/atlas/code/apps", "the page doesn't open the session itself");
      await page.getByRole("dialog").getByRole("button", { name: "apps" }).click();
      await atPath(page, `/sessions/atlas/${startedId}`);
      await see(page, `${CODE_PATH}/apps`);
      reportSessions();
    },
  },
  {
    name: "a start that fails keeps the name that was typed, and can be tried again",
    path: "/folders/atlas/code/apps",
    run: async (page) => {
      answerStart = () => ({ type: "start-failed", problem: "slow" });
      await button(page, "Start a session").click();
      await page.getByLabel("Session name").fill("my fix");
      await button(page, "Start").click();
      await see(page, "Disk not answering");
      expectEqual(await page.getByLabel("Session name").inputValue(), "my fix", "the typed name");
      // From the keyboard, the focus stays in the name box.
      await page.getByLabel("Session name").press("Enter");
      await waitUntil(() => starts().length === 2, "the second try");
      await see(page, "Disk not answering");
      expectEqual(await focusedLabel(page), "Session name", "the focus after it failed");
    },
  },
  {
    name: "a long name never hides what went wrong",
    path: `/folders/atlas/code/${LONG_FOLDER}`,
    isPhone: true,
    run: async (page) => {
      answerStart = async () => {
        await Bun.sleep(500);
        return { type: "start-failed", problem: "slow" };
      };
      await button(page, "Start a session").click();
      await button(page, "Start").click();
      await button(page, "Starting").waitFor();
      await page.keyboard.press("Escape");
      const reason = page.getByRole("alert").getByText("Disk not answering", { exact: true });
      await reason.waitFor();
      const box = (await reason.boundingBox())!;
      expectEqual(box.width > 50 && box.x >= 0 && box.x + box.width <= PHONE.width, true, "the whole reason on screen");
    },
  },
  {
    name: "the folder picker follows a rename, turns off for a removed folder, and forgets an error that was seen",
    path: "/sessions",
    run: async (page) => {
      const pick = async (folderName: string) => {
        await page.getByRole("combobox", { name: "Folder" }).click();
        await page.getByRole("option", { name: folderName }).click();
      };
      answerStart = () => ({ type: "start-failed", problem: "slow" });
      reportFolders([...FOLDERS, LAB]);
      await waitUntil(() => button(page, "Start a session").isEnabled(), "+ to be on");
      await button(page, "Start a session").click();
      await pick("lab");
      reportFolders([...FOLDERS, { ...LAB, folderName: "lab2" }]);
      await page.getByRole("combobox", { name: "Folder" }).filter({ hasText: "lab2" }).waitFor();
      await button(page, "Start").click();
      await see(page, "Disk not answering");
      expectEqual(starts().map(({ place }) => place.folderName), ["lab2"], "the name sent");
      await pick("code");
      await page.getByText("Disk not answering").waitFor({ state: "hidden" });
      await pick("lab2");
      reportFolders(FOLDERS);
      await waitUntil(() => button(page, "Start").isDisabled(), "Start to be off for a removed folder");
      await page.keyboard.press("Escape");
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      expectEqual(await page.getByRole("alert").count(), 0, "errors shown again");
      // Already on Sessions, so it needs no link to itself.
      answerStart = () => ({ type: "start-failed", problem: "unknown" });
      await button(page, "Start a session").click();
      await pick("code");
      await button(page, "Start").click();
      await page.getByRole("alert").filter({ hasText: "May have started" }).waitFor();
      expectEqual(await page.getByRole("dialog").getByRole("link").count(), 0, "links in the picker");
    },
  },
  {
    name: "an unclear start says so and is never sent again, and has to be dismissed first",
    path: "/folders/atlas/code/apps",
    run: async (page) => {
      answerStart = () => ({ type: "start-failed", problem: "unknown" });
      await button(page, "Start a session").click();
      await button(page, "Start").click();
      await page.getByRole("alert").filter({ hasText: "May have started" }).waitFor();
      expectEqual(await button(page, "Start").count(), 0, "a Start button beside it");
      await page.getByRole("dialog").getByRole("link", { name: "Sessions" }).click();
      await atPath(page, "/sessions");
      expectEqual(starts().length, 1, "starts sent");
      // Going there from the dialog dismissed it.
      expectEqual(await page.getByRole("alert").count(), 0, "alerts left");
    },
  },
  {
    name: "closing the dialog mid-start doesn't cancel it: opening it again follows it, and trouble shows on the page",
    path: "/folders/atlas/code/apps",
    run: async (page) => {
      answerStart = async () => {
        await Bun.sleep(1500);
        return { type: "start-failed", problem: "slow" };
      };
      await button(page, "Start a session").click();
      await button(page, "Start").click();
      await button(page, "Starting").waitFor();
      await page.keyboard.press("Escape");
      await button(page, "Start a session").click();
      await button(page, "Starting").waitFor();
      await page.keyboard.press("Escape");
      await page.getByRole("alert").filter({ hasText: "Disk not answering" }).waitFor({ timeout: WAIT_MS });
      expectEqual(starts().length, 1, "starts sent");
      await button(page, "Dismiss").click();
      await page.getByRole("alert").filter({ hasText: "Disk not answering" }).waitFor({ state: "hidden" });
    },
  },
  {
    name: "going back mid-start closes the dialog, and the session never opens itself",
    path: "/folders/atlas/code",
    run: async (page) => {
      answerStart = async ({ sessionId }) => {
        await Bun.sleep(800);
        reportSessions(sessionId);
        return { type: "session-started", sessionId };
      };
      await row(page, "apps").click();
      await row(page, "web").waitFor();
      await button(page, "Start a session").click();
      await button(page, "Start").click();
      await button(page, "Starting").waitFor();
      await page.goBack();
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      await Bun.sleep(1200);
      expectEqual(pathOf(page), "/folders/atlas/code", "the page after it started");
      expectEqual(starts().map(({ place }) => place.subfolderPath), [["apps"]], "where it started");
      reportSessions();
    },
  },
  {
    name: "a name that moves to another folder while its dialog is open closes it, and an emptied folder list says so",
    path: "/folders/atlas/code/apps",
    run: async (page) => {
      await row(page, "web").waitFor();
      await button(page, "Start a session").click();
      await page.getByRole("dialog").waitFor();
      reportFolders([{ folderName: "old", path: CODE_PATH }, { folderName: "code", path: "/Users/joe/lab" }]);
      await page.getByRole("dialog").waitFor({ state: "hidden", timeout: WAIT_MS });
      await waitUntil(() => listsOf("apps").some(({ place }) => place.folderPath === LAB.path), "a list of the new place");
      // Again, from a row this time.
      await row(page, "web").focus();
      reportFolders(FOLDERS);
      await waitUntil(async () => (await focusedLabel(page)) === "apps", "the focus after the name moved");
      expectEqual(starts().length, 0, "starts sent");
      reportFolders([]);
      await see(page, "No such folder");
      reportFolders(FOLDERS);
      await row(page, "web").waitFor();
    },
  },
  ...[false, true].map((isPhone) => ({
    name: `a long conversation opens at its end, never seen scrolling there, with only its latest entries drawn${isPhone ? " (phone)" : ""}`,
    path: "/sessions",
    isPhone,
    run: async (page: Page) => {
      await openChat(page);
      const frames = (await page.evaluate("window.frames_")) as [number, number][];
      expectEqual(frames.length > 0, true, "frames seen");
      expectEqual(Math.max(...frames.map(([gap]) => gap)) <= 10, true, `at the end in every frame (${Math.max(...frames.map(([gap]) => gap))}px away)`);
      expectEqual(Math.max(...frames.map(([, count]) => count)) < 80, true, `only the latest drawn (${frames.at(-1)?.[1]})`);
      expectEqual(await page.evaluate("document.documentElement.scrollHeight <= innerHeight"), true, "the page itself doesn't scroll");
      expectEqual(await page.getByRole("textbox", { name: "Message" }).isVisible(), true, "the message box shows");
    },
  })),
  {
    name: "older entries load above as they're scrolled to, without moving what's being read, down to the first",
    path: "/sessions",
    run: async (page) => {
      await openChat(page);
      await page.locator(VIEWPORT).hover();
      let loads = 0;
      while ((await drawnEntries(page)) < CHAT_LENGTH && loads < 30) {
        const before = await drawnEntries(page);
        // A little way from the top, so there's room for it to move either way.
        await page.evaluate(`document.querySelector('${VIEWPORT}').dispatchEvent(new WheelEvent("wheel", { deltaY: -1, bubbles: true }))`);
        const id = (await page.evaluate(`(() => {
          const view = document.querySelector('${VIEWPORT}');
          view.scrollTop = 200;
          const top = view.getBoundingClientRect().top;
          const item = [...view.querySelectorAll('${ITEM}')].find((one) => one.getBoundingClientRect().bottom > top + 40);
          item.id ||= "seen-" + item.getAttribute("data-message-id") + Math.random().toString(36).slice(2);
          window.topBefore = item.getBoundingClientRect().top;
          return item.id;
        })()`)) as string;
        await waitUntil(async () => (await drawnEntries(page)) > before, "older entries");
        await Bun.sleep(150);
        const moved = Math.abs((await topOf(page, id)) - ((await page.evaluate("window.topBefore")) as number));
        expectEqual(moved <= 2, true, `kept its place after load ${loads + 1} (moved ${Math.round(moved)}px)`);
        loads += 1;
      }
      expectEqual(await drawnEntries(page), CHAT_LENGTH, "all drawn");
      expectEqual(loads > 5, true, `in parts (${loads})`);
      await scrollToTop(page);
      await see(page, "question 0");
    },
  },
  {
    name: "a new entry is followed at the end but doesn't move someone reading above; a sent message shows at once, at the end",
    path: "/sessions",
    run: async (page) => {
      await openChat(page);
      sendChat([{ ...chatEntry(CHAT_LENGTH + 6), text: `followed\n\n${"More words. ".repeat(200)}` }]);
      await see(page, "followed");
      await waitUntil(async () => (await gapFromEnd(page)) <= 10, "the end, followed");

      await page.locator(VIEWPORT).hover();
      await page.mouse.wheel(0, -900);
      await Bun.sleep(500);
      const id = await middleEntry(page);
      const before = await topOf(page, id);
      sendChat([{ ...chatEntry(CHAT_LENGTH + 7), text: `unseen\n\n${"More words. ".repeat(200)}` }]);
      await page.getByText("unseen", { exact: true }).waitFor({ state: "attached" });
      await Bun.sleep(300);
      expectEqual(Math.abs((await topOf(page, id)) - before) <= 2, true, "what's being read stays put");

      await page.getByRole("textbox", { name: "Message" }).fill("sent from above");
      await page.keyboard.press("Enter");
      await see(page, "sent from above");
      await page.getByRole("status", { name: "Sending" }).waitFor({ state: "attached" });
      await waitUntil(async () => (await gapFromEnd(page)) <= 10, "the end, after sending");
      sendChat([{ kind: "prompt", entryId: "sent", position: CHAT_LENGTH + 8, text: "sent from above", imageCount: 0 }]);
      await waitUntil(async () => (await page.getByRole("status", { name: "Sending" }).count()) === 0, "its waiting edge to go");
      expectEqual(await page.getByText("sent from above", { exact: true }).count(), 1, "times it shows");
    },
  },
  {
    name: "a session's message box has the focus when it opens and after a click anywhere, but buttons and selected text keep theirs",
    path: "/sessions",
    run: async (page) => {
      const isInBox = async () => (await focusedLabel(page)) === "Message";
      const inBox = (when: string) => waitUntil(isInBox, `the focus in the box ${when}`);
      reportSessions("chat");
      sendChat([{ ...chatEntry(0), text: "a question to click" }, { ...chatEntry(6), text: "a reply to click and select" }]);
      await page.getByRole("button", { name: "atlas / chat" }).or(page.getByText("chat", { exact: true })).first().click();
      await see(page, "a reply to click and select");
      await inBox("after opening it from the list");
      await page.goto(`${SERVER}/sessions/atlas/chat`);
      await see(page, "a reply to click and select");
      await inBox("after opening its address");

      const blur = () => page.evaluate("document.activeElement.blur()");
      const view = (await page.locator(VIEWPORT).boundingBox())!;
      const header = (await page.locator("header").boundingBox())!;
      const spots: [string, number, number][] = [
        ["empty space in the conversation", view.x + 20, view.y + view.height - 20],
        ["the header", header.x + header.width / 2, header.y + header.height / 2],
        ["the edge of the panel", header.x + 10, view.y + view.height / 2],
      ];
      for (const [name, x, y] of spots) {
        await blur();
        await page.mouse.click(x, y);
        await inBox(`after clicking ${name}`);
      }
      await blur();
      await page.getByText("a reply to click and select").click();
      await inBox("after clicking a message");

      await page.getByRole("button", { name: "Attach image" }).focus();
      const reply = (await page.getByText("a reply to click and select").boundingBox())!;
      await page.mouse.move(reply.x + 2, reply.y + reply.height / 2);
      await page.mouse.down();
      await page.mouse.move(reply.x + 100, reply.y + reply.height / 2, { steps: 5 });
      await page.mouse.up();
      await Bun.sleep(200);
      expectEqual(((await page.evaluate("getSelection().toString()")) as string).length > 3, true, "text stays selected");

      const ask = { id: "t1", tool: "Bash", details: [{ name: "command", text: "bun run migrate" }] };
      const session = { sessionId: "chat", name: "chat", folderName: "code", path: `${CODE_PATH}/apps`, asks: {}, openOutputs: [] };
      await page.mouse.click(view.x + 20, view.y + view.height - 20);
      await page.getByRole("textbox", { name: "Message" }).fill("draft");
      machine.send(JSON.stringify({ type: "sessions", sessions: [{ ...session, state: "needs-you", isTurnOver: false, permissionAsks: [ask] }] }));
      await button(page, "Allow").waitFor();
      expectEqual(await isInBox(), true, "a question doesn't take the focus");
      const order: unknown[] = [];
      while (order.length < 6 && order.at(-1) !== "Allow") {
        await page.keyboard.press("Tab");
        order.push(await focusedLabel(page));
      }
      expectEqual(order, ["Attach image", "Send", "Deny", "Allow"], "Tab goes from the box to the buttons");
      await button(page, "Allow").click();
      machine.send(JSON.stringify({ type: "sessions", sessions: [{ ...session, state: "idle" }] }));
      await button(page, "Allow").waitFor({ state: "detached" });
      await inBox("once the question is answered");
    },
  },
  ...[false, true].map((isPhone) => ({
    name: `Claude's questions are answered together, by option and in your own words${isPhone ? " (phone)" : ""}`,
    path: "/sessions",
    isPhone,
    run: async (page: Page) => {
      await openChat(page);
      const options = (...labels: string[]) => labels.map((label) => ({ label, description: `About ${label}` }));
      const questions = [
        { question: "Which size?", header: "Size", options: options("Small", "Large"), multiSelect: false },
        { question: "Which colors?", header: "Colors", options: options("Red", "Blue"), multiSelect: true },
      ];
      const session = { sessionId: "chat", name: "chat", folderName: "code", path: `${CODE_PATH}/apps`, asks: {}, openOutputs: [] };
      const asking = { ...session, state: "needs-you", isTurnOver: false, permissionAsks: [{ id: "q1", tool: "AskUserQuestion", details: null, questions }] };
      machine.send(JSON.stringify({ type: "sessions", sessions: [asking] }));
      const form = page.getByRole("form", { name: "Questions" });
      await form.waitFor();
      const option = (name: string) => form.getByRole("button", { name });
      expectEqual(await button(page, "Answer").isDisabled(), true, "no answer yet");
      await option("Small").click();
      await form.getByRole("textbox", { name: "Other: Which size?" }).fill("12 mm");
      expectEqual(await option("Small").getAttribute("aria-pressed"), "false", "its own words replace the option");
      await option("Red").click();
      await option("Blue").click();
      // A new report doesn't undo what's picked or typed.
      machine.send(JSON.stringify({ type: "sessions", sessions: [{ ...asking, context: { usedTokens: 1000, maxTokens: 200_000 } }] }));
      await Bun.sleep(300);
      expectEqual(await form.getByRole("textbox", { name: "Other: Which size?" }).inputValue(), "12 mm", "still typed");
      const width = (await form.boundingBox())!.width;
      expectEqual(width <= page.viewportSize()!.width, true, "fits the screen");
      const before = commands.length;
      await button(page, "Answer").click();
      await waitUntil(() => commands.length > before, "the answers");
      const { type, ...sent } = commands.at(-1) as Record<string, unknown> & { type: string };
      expectEqual([type, sent.toolUseId, sent.answers], ["answer-questions", "q1", [{ choices: [], text: "12 mm" }, { choices: [0, 1] }]], "what was sent");
      machine.send(JSON.stringify({ type: "sessions", sessions: [{ ...session, state: "idle" }] }));
      await form.waitFor({ state: "detached" });
    },
  })),
  ...[false, true].map((isPhone) => ({
    name: `the newest progress shows three thin bars under the message box, and shows in the sessions list${isPhone ? " (phone)" : ""}`,
    path: "/sessions",
    isPhone,
    run: async (page: Page) => {
      await openChat(page);
      const reportOf = (done: number) => ({
        bars: Array.from({ length: 10 }, (_, index) => ({ label: `A long enough label for bar ${index}`, done, doing: 2, total: 10 })),
        counts: [{ label: "waiting", count: 3 }],
        notes: [{ label: "Next", text: "One long line of words that has to wrap. ".repeat(5).trim() }],
      });
      const [older, newer] = ["0c1d9f3e-2b4a-4c6d-8e0f-a1b2c3d4e5f6", "1c1d9f3e-2b4a-4c6d-8e0f-a1b2c3d4e5f6"];
      const entryOf = (entryId: string, position: number, done: number) => ({ kind: "output", entryId, position, outputKind: "progress", fields: reportOf(done) });
      sendChat([entryOf(older, CHAT_LENGTH, 3), entryOf(newer, CHAT_LENGTH + 1, 5)]);
      const session = { sessionId: "chat", name: "chat", folderName: "code", path: `${CODE_PATH}/apps`, state: "idle", asks: {}, openOutputs: [] };
      machine.send(JSON.stringify({ type: "sessions", sessions: [{ ...session, latestOutputs: { progress: { id: newer, atMs: Date.now(), fields: reportOf(5) } } }] }));
      const inChat = page.locator(VIEWPORT).getByRole("region", { name: "Progress" });
      const reports = page.getByRole("region", { name: "Progress" });
      await waitUntil(async () => (await reports.count()) === 2 && (await inChat.count()) === 1, "one under the box and the older one in the conversation");
      expectEqual(await inChat.getByRole("progressbar").first().getAttribute("aria-valuenow"), "3", "the older one's bar");
      const newest = reports.last();
      expectEqual(await newest.getByRole("progressbar").first().getAttribute("aria-valuenow"), "5", "the newest one's bar");
      expectEqual(await newest.getByRole("progressbar").count(), 3, "three bars at a time");
      await button(page, "Later bars").click();
      await waitUntil(async () => (await newest.getByRole("progressbar").first().getAttribute("aria-label")) === "A long enough label for bar 3", "the next three");
      const screen = page.viewportSize()!;
      const box = (await newest.boundingBox())!;
      const messageBox = (await page.getByRole("textbox", { name: "Message" }).boundingBox())!;
      expectEqual(box.y >= messageBox.y + messageBox.height && box.y + box.height <= screen.height && box.x + box.width <= screen.width, true, "under the message box, on the screen");
      await page.goto(`${SERVER}/sessions`);
      const small = page.getByRole("progressbar", { name: "chat progress" });
      await small.waitFor();
      expectEqual([await small.getAttribute("aria-valuenow"), await small.getAttribute("aria-valuemax")], ["50", "100"], "the overall bar");

      // Turned off in the account menu, no progress shows anywhere, until it's turned on.
      const toggle = async () => {
        await (isPhone ? button(page, "Account") : page.getByRole("button", { name: "joeboylson" })).click();
        await page.getByRole("menuitemcheckbox", { name: "Progress bars" }).click();
        await page.keyboard.press("Escape");
      };
      await toggle();
      await small.waitFor({ state: "detached" });
      await page.goto(`${SERVER}/sessions/atlas/chat`);
      await page.getByRole("textbox", { name: "Message" }).waitFor();
      await waitUntil(async () => (await reports.count()) === 0, "no progress in the chat");
      await toggle();
      await waitUntil(async () => (await reports.count()) === 2, "progress back");

      // Dismissed, the newest goes from under the box and the list, even after a reload, until a newer one comes.
      await button(page, "Dismiss progress").click();
      await waitUntil(async () => (await reports.count()) === 1 && (await inChat.count()) === 1, "only the older one, in the conversation");
      await page.reload();
      await inChat.waitFor();
      expectEqual(await reports.count(), 1, "still dismissed after a reload");
      const newest3 = "2c1d9f3e-2b4a-4c6d-8e0f-a1b2c3d4e5f6";
      machine.send(JSON.stringify({ type: "sessions", sessions: [{ ...session, latestOutputs: { progress: { id: newest3, atMs: Date.now(), fields: reportOf(7) } } }] }));
      await waitUntil(async () => (await newest.getByRole("progressbar").first().getAttribute("aria-valuenow")) === "7", "a newer one shows");
    },
  })),
  ...[false, true].map((isPhone) => ({
    name: `a session's reply length is set with its slider, and replaced replies don't show${isPhone ? " (phone)" : ""}`,
    path: "/sessions",
    isPhone,
    run: async (page: Page) => {
      await openChat(page);
      const session = { sessionId: "chat", name: "chat", folderName: "code", path: `${CODE_PATH}/apps`, state: "idle", asks: {}, openOutputs: [] };
      const report = (replyLevel: number) => machine.send(JSON.stringify({ type: "sessions", sessions: [{ ...session, replyLevel }] }));
      report(3);
      await button(page, "Reply length 3").click();
      const slider = page.getByRole("slider", { name: "Reply length" });
      await slider.waitFor();
      await see(page, "60 words");
      const before = commands.length;
      await slider.fill("1");
      await waitUntil(() => commands.length > before, "the new level");
      const { type, ...sent } = commands.at(-1) as Record<string, unknown> & { type: string };
      expectEqual([type, sent.sessionId, sent.level], ["set-reply-level", "chat", 1], "what was sent");
      await see(page, "15 words");
      report(1);
      await slider.fill("10");
      await see(page, "No limit");
      report(10);
      const box = (await slider.boundingBox())!;
      expectEqual(box.x >= 0 && box.x + box.width <= page.viewportSize()!.width, true, "the slider fits the screen");
      await page.keyboard.press("Escape");
      await button(page, "Reply length 10").waitFor();

      const long = { kind: "text", entryId: "long", position: CHAT_LENGTH, text: "the long reply" };
      sendChat([long]);
      await see(page, "the long reply");
      sendChat([{ ...long, isReplaced: true }, { kind: "text", entryId: "short", position: CHAT_LENGTH + 1, text: "the short reply" }]);
      await see(page, "the short reply");
      await waitUntil(async () => (await page.getByText("the long reply").count()) === 0, "the long reply to go");
    },
  })),
  ...[false, true].map((isPhone) => ({
    name: `the arrow back to the latest message is whole and in the middle, and goes there${isPhone ? " (phone)" : ""}`,
    path: "/sessions",
    isPhone,
    run: async (page: Page) => {
      await openChat(page);
      const view = (await page.locator(VIEWPORT).boundingBox())!;
      await page.mouse.move(view.x + view.width / 2, view.y + view.height / 2);
      await page.mouse.wheel(0, -1500);
      const arrow = button(page, "Scroll to end");
      await waitUntil(async () => (await arrow.getAttribute("data-active")) === "true", "the arrow");
      // Wait for it to finish sliding in.
      await Bun.sleep(500);
      const box = (await arrow.boundingBox())!;
      expectEqual(box.x >= view.x && box.x + box.width <= view.x + view.width, true, `inside the conversation (${JSON.stringify({ box, view })})`);
      expectEqual(Math.abs(box.x + box.width / 2 - (view.x + view.width / 2)) <= 1, true, `in the middle (${JSON.stringify({ box, view })})`);
      expectEqual(await arrow.evaluate((element) => (globalThis as any).getComputedStyle(element).borderTopWidth), "1px", "its border");
      await arrow.click();
      await waitUntil(async () => (await gapFromEnd(page)) <= 1, "the latest message");
    },
  })),
  {
    name: "on a touch screen, opening a session or tapping its conversation doesn't open the keyboard",
    path: "/sessions",
    isPhone: true,
    run: async (page) => {
      await openChat(page);
      expectEqual(await page.evaluate("matchMedia('(pointer: fine)').matches"), false, "a touch screen");
      expectEqual((await focusedLabel(page)) === "Message", false, "focused when opened");
      const view = (await page.locator(VIEWPORT).boundingBox())!;
      await page.touchscreen.tap(view.x + view.width / 2, view.y + view.height / 2);
      await Bun.sleep(200);
      expectEqual((await focusedLabel(page)) === "Message", false, "focused after a tap on the conversation");
      await page.getByRole("textbox", { name: "Message" }).tap();
      expectEqual(await focusedLabel(page), "Message", "focused when tapped itself");
    },
  },
  {
    name: "the waiting message that's picked is the one sent now, this page's or another's, and the focus goes back to the box",
    path: "/sessions",
    run: async (page) => {
      const session = { sessionId: "chat", name: "chat", folderName: "code", path: `${CODE_PATH}/apps`, state: "working", isTurnOver: false, asks: {}, openOutputs: [] };
      const report = (...waitingMessages: object[]) => machine.send(JSON.stringify({ type: "sessions", sessions: [{ ...session, ...(waitingMessages.length > 0 && { waitingMessages }) }] }));
      report();
      await page.goto(`${SERVER}/sessions/atlas/chat`);
      const box = page.getByRole("textbox", { name: "Message" });
      await box.fill("mine");
      await page.keyboard.press("Enter");
      await see(page, "mine");
      expectEqual(await button(page, "Send now").count(), 0, "buttons while it's on its way");
      report({ id: "theirs-1", text: "from a phone" }, { id: "mine-1", text: "mine" });
      await waitUntil(async () => (await button(page, "Send now").count()) === 2, "a button on each");
      expectEqual(await page.getByText("mine", { exact: true }).count(), 1, "times this page's shows");
      const buttonOn = (text: string) => page.locator('[data-slot="message"]').filter({ hasText: text }).getByRole("button", { name: "Send now" });
      await buttonOn("mine").click();
      await waitUntil(() => sentNow().length === 1, "the machine to be asked");
      report({ id: "theirs-1", text: "from a phone" });
      sendChat([{ kind: "prompt", entryId: "mine", position: 0, text: "mine", imageCount: 0 }]);
      await waitUntil(async () => (await button(page, "Send now").count()) === 1, "its button to go");
      await waitUntil(async () => (await focusedLabel(page)) === "Message", "the focus back in the box");
      await buttonOn("from a phone").click();
      await waitUntil(() => sentNow().length === 2, "the machine to be asked again");
      expectEqual(sentNow(), ["mine-1", "theirs-1"], "what was sent now");
    },
  },
  ...[false, true].map((isPhone) => ({
    name: `a wide code block and table scroll by themselves, not the chat${isPhone ? " (phone)" : ""}`,
    path: "/sessions",
    isPhone,
    run: async (page: Page) => {
      const wide = "const words = 1; ".repeat(40);
      const row = `| ${"wide_cell_here | ".repeat(20)}`;
      const markdown = `\`\`\`ts\n${wide}\n\`\`\`\n\n${row}\n| ${"- | ".repeat(20)}\n${row}`;
      reportSessions("chat");
      sendChat([{ kind: "prompt", entryId: "asked", position: 0, text: `first line\nsecond line\n\n${markdown}`, imageCount: 0 }, { kind: "text", entryId: "told", position: 1, text: markdown }]);
      await page.goto(`${SERVER}/sessions/atlas/chat`);
      await page.locator("pre").nth(1).waitFor();
      const widths = (selector: string) => page.locator(selector).evaluateAll((found) => found.map((one) => [one.scrollWidth, one.clientWidth] as [number, number]));
      for (const selector of ["pre", `${VIEWPORT} table`]) {
        expectEqual((await widths(selector)).map(([content, shown]) => content > shown), [true, true], `${selector} scrolls`);
      }
      for (const selector of ["html", VIEWPORT]) {
        expectEqual((await widths(selector)).every(([content, shown]) => content <= shown), true, `${selector} doesn't scroll sideways`);
      }
      const [first, second] = await Promise.all(["first line", "second line"].map((text) => page.getByText(text).first().innerText()));
      expectEqual([first, second], ["first line\nsecond line", "first line\nsecond line"], "a person's line breaks");
    },
  })),
  ...[false, true].map((isPhone) => ({
    name: `a session's context shows a warning, hands off, and sets when its machine's sessions do${isPhone ? " (phone)" : ""}`,
    path: "/sessions",
    isPhone,
    run: async (page: Page) => {
      let settings: HandoffSettings = { isAuto: false, warnPercent: 90, autoPercent: 80, timing: "after-task" };
      const session = { sessionId: "chat", name: "chat", folderName: "code", path: `${CODE_PATH}/apps`, state: "idle", asks: {}, openOutputs: [] };
      const report = (changes: object = {}) =>
        machine.send(JSON.stringify({ type: "sessions", sessions: [{ ...session, context: { usedTokens: 850_000, maxTokens: 1_000_000 }, handoffSettings: settings, ...changes }] }));
      onCommand = (command) => {
        if (command.type !== "set-handoff-settings") return;
        settings = command.settings;
        report();
      };
      report();
      await page.goto(`${SERVER}/sessions/atlas/chat`);
      const context = button(page, "Context 85%");
      expectEqual(await context.locator(".text-warning").count().then(async (count) => (await context.waitFor(), count)), 0, "warned below the limit");
      await context.click();
      await see(page, "850k / 1M");
      await page.keyboard.press("Enter");
      await Bun.sleep(200);
      expectEqual(commands, [], "what Enter did as it opened");
      const warn = page.getByLabel("Warn %");
      expectEqual(await page.getByLabel("Auto %").count(), 0, "an auto limit while it's off");
      // Turned on with the warning above its limit, the warning comes down.
      await page.getByRole("switch", { name: "Auto" }).click();
      await page.getByLabel("Auto %").waitFor();
      await waitUntil(async () => (await warn.inputValue()) === "80", "the warning to come down");
      await page.getByLabel("Auto %").fill("10");
      expectEqual(await page.getByLabel("Auto %").getAttribute("aria-invalid"), "true", "too low a limit marked");
      await page.keyboard.press("Enter");
      await waitUntil(async () => (await page.getByLabel("Auto %").inputValue()) === "80", "a limit that's too low to go back");
      await page.getByLabel("Auto %").fill("90");
      await page.keyboard.press("Enter");
      await waitUntil(() => settings.autoPercent === 90, "the limit to be saved");
      await warn.fill("70");
      await page.getByLabel("Auto %").focus();
      await waitUntil(() => settings.warnPercent === 70, "the warning to be saved as it's left");
      await page.getByRole("combobox", { name: "When" }).click();
      await page.getByRole("option", { name: "Mid-task" }).click();
      await waitUntil(() => settings.timing === "mid-task", "the timing to be saved");
      expectEqual(settings, { isAuto: true, warnPercent: 70, autoPercent: 90, timing: "mid-task" }, "settings");
      expectEqual(commands.length, 4, "changes sent");
      await waitUntil(async () => (await context.locator(".text-warning").count()) === 1, "the warning");
      await button(page, "Hand off").click();
      await waitUntil(() => commands.at(-1)?.type === "hand-off-session", "the handoff to be asked for");
      report({ state: "working", handoff: "writing" });
      await button(page, "Context 85%, handing off").click();
      expectEqual(await button(page, "Hand off").isDisabled(), true, "no second handoff");
      expectEqual(await page.evaluate("document.documentElement.scrollWidth <= innerWidth"), true, "nothing past the edge");
    },
  })),
  ...[false, true].map((isPhone) => ({
    name: `a session's loop is started, refused, changed, restarted and stopped${isPhone ? " (phone)" : ""}`,
    path: "/sessions",
    isPhone,
    run: async (page: Page) => {
      const session = { sessionId: "chat", name: "chat", folderName: "code", path: `${CODE_PATH}/apps`, state: "idle", asks: {}, openOutputs: [] };
      let loop: LoopShown | undefined;
      let startedAtMs = 0;
      const report = () => machine.send(JSON.stringify({ type: "sessions", sessions: [{ ...session, ...(loop && { loop }) }] }));
      onCommand = (command) => {
        if (command.type === "stop-loop") loop = undefined;
        if (command.type === "save-loop") {
          const { action, message: asked, schedule, limit } = command.change;
          if (schedule === "hourly") {
            machine.send(JSON.stringify({ type: "error", message: "that isn't a cron schedule", requestId: command.requestId }));
            return;
          }
          if (asked && "file" in asked && asked.file === "/elsewhere/prompt.md") {
            machine.send(JSON.stringify({ type: "error", message: "That file isn't allowed", requestId: command.requestId }));
            return;
          }
          if (action !== "edit") startedAtMs += 1;
          const message = asked ?? loop!.message;
          loop = { message, schedule, limit, startedAtMs, sentRuns: 1, hasEnded: false, nextRunMs: Date.now(), recentRuns: [{ atMs: 1, outcome: "skipped", reason: "busy" }] };
        }
        report();
      };
      report();
      await page.goto(`${SERVER}/sessions/atlas/chat`);
      const dialog = page.getByRole("dialog");
      const waitForClosed = () => dialog.waitFor({ state: "hidden" });
      // A phone keeps it in the menu until there's a loop.
      await (isPhone ? button(page, "Session actions") : button(page, "Loop")).waitFor();
      expectEqual(await button(page, "Loop").count(), isPhone ? 0 : 1, "loop buttons without a loop");
      if (isPhone) {
        await button(page, "Session actions").click();
        await page.getByRole("menuitem", { name: "Loop" }).click();
      } else await button(page, "Loop").click();
      expectEqual(await button(page, "Start loop").isDisabled(), true, "no start without a message");
      await dialog.getByLabel("Message", { exact: true }).fill("check the build");
      await dialog.getByLabel("Schedule (cron)", { exact: true }).fill("hourly");
      await button(page, "Start loop").click();
      await dialog.getByText("atlas: that isn't a cron schedule", { exact: true }).waitFor();
      expectEqual(await dialog.getByLabel("Message", { exact: true }).inputValue(), "check the build", "what was typed, after a refusal");
      await dialog.getByLabel("Schedule (cron)", { exact: true }).fill("*/5 * * * *");
      await button(page, "Start loop").click();
      await waitForClosed();
      expectEqual(loop?.message, { text: "check the build" }, "the new loop's message");

      await button(page, "Loop, running").click();
      await see(page, "1 / 24");
      await see(page, "Busy");
      await page.getByRole("spinbutton", { name: "Runs" }).fill("5");
      // A report while it's open doesn't undo what's typed, or the message changed elsewhere.
      loop = { ...loop!, message: { text: "changed elsewhere" }, sentRuns: 2 };
      report();
      await see(page, "2 / 24");
      expectEqual(await page.getByRole("spinbutton", { name: "Runs" }).inputValue(), "5", "typed runs after a report");
      expectEqual(await page.evaluate("document.documentElement.scrollWidth <= innerWidth"), true, "nothing past the edge");
      await button(page, "Save loop").click();
      await waitForClosed();
      expectEqual([loop?.limit, loop?.message], [{ runs: 5 }, { text: "changed elsewhere" }], "the edited loop");

      await button(page, "Loop, running").click();
      await button(page, "Restart loop").click();
      await waitForClosed();
      expectEqual(startedAtMs, 2, "restarted once");

      loop = { ...loop!, message: { file: "/work/prompt.md" }, hasEnded: true, nextRunMs: null };
      report();
      await button(page, "Loop, ended").click();
      const file = dialog.getByLabel("File", { exact: true });
      expectEqual(await file.inputValue(), "/work/prompt.md", "the loop's file");
      await file.fill("/elsewhere/prompt.md");
      await button(page, "Save loop").click();
      await dialog.getByText("atlas: That file isn't allowed", { exact: true }).waitFor();
      expectEqual(await file.inputValue(), "/elsewhere/prompt.md", "the path, after a refusal");
      await file.fill("/code/prompt.md");
      await button(page, "Save loop").click();
      await waitForClosed();
      expectEqual(loop?.message, { file: "/code/prompt.md" }, "the new file");
      await button(page, "Loop, running").click();
      await dialog.getByRole("combobox", { name: "Message from" }).click();
      await page.getByRole("option", { name: "Message", exact: true }).click();
      expectEqual(await button(page, "Save loop").isDisabled(), true, "no save without a message");
      await button(page, "Stop loop").click();
      await waitForClosed();
      await button(page, "Loop, running").waitFor({ state: "detached" });
    },
  })),
  ...[false, true].map((isPhone) => ({
    name: `every session's state and actions fit the page, and stopping one asks first${isPhone ? " (phone)" : ""}`,
    path: "/sessions",
    isPhone,
    run: async (page: Page) => {
      const session = (sessionId: string, state: string) => ({
        sessionId,
        name: sessionId,
        folderName: "code",
        path: `${CODE_PATH}/apps/web/components`,
        state,
        asks: { status: { state: "answered", atMs: 1, latest: { state: "working", note: "A long note about what this session is doing right now. ".repeat(3).trim() } } },
        openOutputs: [],
        context: { usedTokens: 170_000, maxTokens: 200_000 },
      });
      machine.send(JSON.stringify({ type: "sessions", sessions: [session("a-session-name-as-long-as-they-can-get", "needs-you"), session("quick", "idle")] }));
      const fits = async (what: string, box: { x: number; width: number } | null) =>
        expectEqual(box !== null && box.x >= 0 && box.x + box.width <= page.viewportSize()!.width, true, `${what} on the screen (${JSON.stringify(box)})`);
      const menu = button(page, "quick actions");
      await menu.waitFor();
      await fits("a session's menu", await menu.boundingBox());
      const groups = page.getByRole("heading", { level: 2 });
      expectEqual(await groups.allInnerTexts().then((texts) => texts.map((text) => text.replace(/\s+/g, " ").toLowerCase())), ["needs you 1", "ready 1"], "the groups, what needs you first");
      await fits("its group", await groups.first().boundingBox());
      expectEqual(await page.evaluate("document.documentElement.scrollWidth <= innerWidth"), true, "no sideways scrolling");
      if (isPhone) expectEqual((await menu.boundingBox())!.width >= 44 && (await menu.boundingBox())!.height >= 44, true, "its menu is big enough to tap");

      await menu.click();
      await page.getByRole("menuitem", { name: "Ask for an update" }).click();
      await waitUntil(() => commands.some(({ type }) => type === "ask-for-output"), "the ask");
      await waitUntil(async () => (await focusedLabel(page)) === "quick actions", "the focus back on the menu");
      const stop = async () => {
        await menu.click();
        await page.getByRole("menuitem", { name: "Stop" }).click();
        await page.getByRole("heading", { name: "Stop quick?" }).waitFor();
      };
      const stops = () => commands.filter(({ type }) => type === "stop-session").length;
      await stop();
      await button(page, "Cancel").click();
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      expectEqual(stops(), 0, "stops after Cancel");
      await waitUntil(async () => (await focusedLabel(page)) === "quick actions", "the focus back after the dialog");
      await stop();
      await button(page, "Stop").click();
      await waitUntil(() => stops() === 1, "one stop");
      expectEqual(pathOf(page), "/sessions", "the address: none of that opens it");
      await page.getByText("quick", { exact: true }).locator("xpath=ancestor::li").click({ position: { x: 150, y: 12 } });
      await atPath(page, "/sessions/atlas/quick");

      // Its own page renames it (any text) and stops it, then goes back to the list.
      await button(page, "Session actions").click();
      await page.getByRole("menuitem", { name: "Rename" }).click();
      await page.getByRole("dialog").getByRole("textbox").fill("  Quick fix @ home ");
      await button(page, "Save").click();
      await waitUntil(() => commands.some((command) => command.type === "rename-session" && command.name === "Quick fix @ home" && command.sessionId === "quick"), "the rename");
      await button(page, "Session actions").click();
      await page.getByRole("menuitem", { name: "Stop" }).click();
      await button(page, "Stop").click();
      await waitUntil(() => stops() === 2, "the second stop");
      await atPath(page, "/sessions");
    },
  })),
  ...[false, true].map((isPhone) => ({
    name: `every main page is one tap away, and a session has the whole screen${isPhone ? " (phone)" : ""}`,
    path: "/machines",
    isPhone,
    run: async (page: Page) => {
      for (const [name, path] of [["Sessions", "/sessions"], ["Folders", "/folders"], ["Settings", "/settings"], ["Machines", "/machines"]] as const) {
        // The page title counts as a link too, though it isn't one to click.
        const link = page.getByRole("link", { name, exact: true }).and(page.locator("a"));
        await link.first().waitFor();
        expectEqual(await link.count(), 1, `links to ${name}`);
        const box = (await link.boundingBox())!;
        expectEqual(box.y + box.height <= page.viewportSize()!.height, true, `${name} is on the screen`);
        if (isPhone) expectEqual(box.height >= 44 && box.width >= 44, true, `${name} is big enough to tap`);
        await link.click();
        await atPath(page, path);
        await waitUntil(async () => (await link.getAttribute("aria-current")) === "page", `${name} marked as open`);
      }
      await page.evaluate("document.fonts.ready");
      expectEqual(await page.evaluate('document.fonts.check("17px Geist Variable") && [...document.fonts].some((font) => font.family.includes("Geist Variable") && font.status === "loaded")'), true, "its own font loaded");
      if (isPhone) {
        await button(page, "Account").click();
        await page.getByRole("menuitemradio", { name: "Dark" }).click();
        await waitUntil(() => page.evaluate("document.documentElement.classList.contains('dark')") as Promise<boolean>, "dark colors");
        // Each color the page can use: only a state's has any color in it, and
        // none is still light mode's, which is Slag's.
        const colors = (await page.evaluate(`(() => {
          const read = () => {
            const style = getComputedStyle(document.documentElement);
            const names = ["background", "foreground", "card", "popover", "primary", "primary-foreground", "secondary", "muted", "muted-foreground", "accent", "border", "input", "ring", "sidebar", "sidebar-accent", "sidebar-ring", "brand", "on-brand", "selection", "destructive", "success", "warning", "info"];
            const context = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d");
            return names.map((name) => {
              // On black: reading back a see-through color would change it.
              context.fillStyle = "black";
              context.fillRect(0, 0, 1, 1);
              context.fillStyle = style.getPropertyValue("--" + name).trim();
              context.fillRect(0, 0, 1, 1);
              return [name, [...context.getImageData(0, 0, 1, 1).data].join()];
            });
          };
          const dark = read();
          document.documentElement.classList.remove("dark");
          const light = Object.fromEntries(read());
          document.documentElement.classList.add("dark");
          return dark.map(([name, color]) => [name, color, light[name]]);
        })()`)) as [string, string, string][];
        const states = ["destructive", "success", "warning", "info"];
        // A browser can round each part of a see-through gray a little differently.
        const isGray = (color: string) => {
          const parts = color.split(",").slice(0, 3).map(Number);
          return Math.max(...parts) - Math.min(...parts) <= 2;
        };
        expectEqual(colors.filter(([name, color]) => !states.includes(name) && !isGray(color)), [], "colors in dark mode that aren't gray");
        expectEqual(colors.filter(([, dark, light]) => dark === light), [], "light mode's colors left in dark mode");
        expectEqual(await page.locator('meta[name="theme-color"]').getAttribute("content"), "#0a0a0a", "the browser bar's color");
      }
      await openChat(page);
      expectEqual(await page.getByRole("navigation", { name: "Main" }).count(), 0, "bottom bars in a session");
      const size = await page.getByText(`reply ${CHAT_LENGTH - 1}`, { exact: true }).first().evaluate((element: any) => (globalThis as any).getComputedStyle(element).fontSize);
      expectEqual(size, "17px", "the size of what's read");
    },
  })),
  {
    name: "the logo is the same from top to bottom, with no empty edge",
    path: "/sessions",
    run: async (page: Page) => {
      const logo = page.locator('[data-slot="logo"]');
      await logo.waitFor();
      const png = (await logo.screenshot()).toString("base64");
      const rows = (await page.evaluate(`(async () => {
        const image = new Image();
        image.src = "data:image/png;base64,${png}";
        await image.decode();
        const canvas = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height });
        const context = canvas.getContext("2d");
        context.drawImage(image, 0, 0);
        const { data } = context.getImageData(0, 0, image.width, image.height);
        const isInk = (x, y) => data[(y * image.width + x) * 4] < 128;
        return Array.from({ length: image.height }, (_, y) => Array.from({ length: image.width }, (_, x) => (isInk(x, y) ? "#" : ".")).join(""));
      })()`)) as string[];
      expectEqual([rows.length, rows[0]!.length], [18, 30], "its size: 15 by 9 dots of 2 pixels");
      expectEqual(rows, rows.toReversed(), "upside down");
      expectEqual([0, 10, 20].map((start) => rows.every((row) => row.slice(start, start + 10) === [...row.slice(start, start + 10)].reverse().join(""))), [true, true, true], "each mark, back to front");
      expectEqual([rows.some((row) => row.startsWith("#")), rows.some((row) => row.endsWith("#")), rows[0]!.includes("#"), rows.at(-1)!.includes("#")], [true, true, true, true], "ink on its left, right, top and bottom edges");
    },
  },
  ...[false, true].map((isPhone) => ({
    name: `every mark lands on whole pixels, so its dots are sharp${isPhone ? " (phone)" : ""}`,
    path: "/sessions",
    isPhone,
    run: async (page: Page) => {
      const blurred = async (where: string) => {
        await page.locator(".block-done").first().waitFor();
        await Bun.sleep(300);
        const found = await page.evaluate(`[...document.querySelectorAll("span.block-none, span.block-doing, span.block-done")].map((mark) => [mark, mark.getBoundingClientRect()]).filter(([mark, box]) => box.width > 0 && !mark.closest(".block-loading") && [box.x, box.y, box.width, box.height].some((part) => Math.abs(part - Math.round(part)) > 0.01)).map(([mark, box]) => [mark.className.match(/block-\\w+/)[0], (mark.parentElement.textContent || mark.parentElement.getAttribute("aria-label")).slice(0, 24), box.x, box.y, box.width, box.height].join(" "))`);
        expectEqual(found, [], `marks between pixels on ${where}`);
      };
      const session = (sessionId: string, state: string) => ({ sessionId, name: sessionId, folderName: "code", path: `${CODE_PATH}/apps`, state, asks: {}, openOutputs: [], context: { usedTokens: 170_000, maxTokens: 200_000 }, handoffSettings: { isAuto: true, warnPercent: 60, autoPercent: 90, timing: "after-task" } });
      const sessions = [session("asking", "needs-you"), session("chat", "working"), session("quick", "idle")];
      machine.send(JSON.stringify({ type: "sessions", sessions }));
      await see(page, "quick");
      await blurred("Sessions");
      await page.goto(`${SERVER}/machines`);
      await see(page, "Connected");
      await blurred("Machines");
      sendChat([{ kind: "tool", entryId: "run", position: 0, toolName: "Bash", summary: "run", outcome: "running" }]);
      await page.goto(`${SERVER}/sessions/atlas/chat`);
      await page.getByRole("status", { name: "Working" }).waitFor();
      await blurred("a session");
      if (isPhone) return;
      for (const width of [1281, 1366, 1439, 1723]) {
        await page.setViewportSize({ width, height: 900 });
        await blurred(`a session ${width} pixels wide`);
        const middles = (await page.evaluate(`["[data-slot=input-group]", "[data-slot=sidebar-inset]"].map((name) => { const box = document.querySelector(name).getBoundingClientRect(); return box.x + box.width / 2; })`)) as number[];
        expectEqual(Math.abs(middles[0]! - middles[1]!) <= 1, true, `still in the middle at ${width} (${middles})`);
      }
    },
  })),
  ...[false, true].map((isPhone) => ({
    name: `after sending, only Claude's marks move, and they hold still with reduced motion${isPhone ? " (phone)" : ""}`,
    path: "/sessions",
    isPhone,
    run: async (page: Page) => {
      await openChat(page);
      const session = { sessionId: "chat", name: "chat", folderName: "code", path: `${CODE_PATH}/apps`, asks: {}, openOutputs: [] };
      const report = (more: object) => machine.send(JSON.stringify({ type: "sessions", sessions: [{ ...session, ...more }] }));
      // What's moving on and on, by the element it's in.
      const moving = () =>
        page.evaluate(`[...new Set(document.getAnimations().filter((one) => one.playState === "running" && one.effect.getTiming().iterations === Infinity).map((one) => one.effect.target.parentElement.getAttribute("aria-label")))]`);
      await page.getByRole("textbox", { name: "Message" }).fill("what's next?");
      await button(page, "Send").click();
      const bubble = page.locator('[data-slot="bubble-content"]').filter({ hasText: "what's next?" });
      await page.getByRole("status", { name: "Sending" }).waitFor({ state: "attached" });
      expectEqual(await bubble.locator(".block-none").count(), 1, "the waiting message's edge");
      expectEqual(await moving(), [], "moving while it's sent");
      const text = (await bubble.getByText("what's next?", { exact: true }).boundingBox())!;
      const edge = (await bubble.locator(".block-none").boundingBox())!;
      expectEqual(text.x + text.width <= edge.x, true, "the edge doesn't cover its words");

      report({ state: "working", isTurnOver: false, waitingMessages: [{ id: "w1", text: "what's next?" }] });
      await page.getByRole("status", { name: "Working" }).waitFor();
      await button(page, "Send now").waitFor();
      expectEqual(await moving(), ["Working"], "moving while Claude works and a message waits");
      await page.emulateMedia({ reducedMotion: "reduce" });
      await waitUntil(async () => Bun.deepEquals(await moving(), []), "it to hold still");
      const marks = await page.getByRole("status", { name: "Working" }).evaluate((element: any) => {
        const strip = element.querySelector(".block-loading");
        const left = strip.getBoundingClientRect().left - element.getBoundingClientRect().left;
        return [...[...strip.children].map((child: any) => ["none", "doing", "done"].find((fill) => child.classList.contains(`block-${fill}`))), Math.round(left)];
      });
      expectEqual(marks, ["none", "doing", "done", "doing", "none", 0], "what it holds still as: the logo");
      await page.emulateMedia({ reducedMotion: "no-preference" });

      report({ state: "idle" });
      sendChat([{ kind: "prompt", entryId: "saved", position: CHAT_LENGTH, text: "what's next?", imageCount: 0 }]);
      await waitUntil(async () => (await bubble.locator(".block-none").count()) === 0, "the edge to go once Claude has it");
      const styleOf = (element: any) => { const style = (globalThis as any).getComputedStyle(element); return [style.textTransform, style.fontFamily.includes("Mono")]; };
      expectEqual(await page.getByText("Ready", { exact: true }).first().evaluate(styleOf), ["uppercase", true], "a tag");
      expectEqual(await bubble.getByText("what's next?", { exact: true }).evaluate(styleOf), ["none", false], "what someone wrote");
    },
  })),
  ...[false, true].map((isPhone) => ({
    name: `a permission question shows the whole command and where it would run${isPhone ? " (phone)" : ""}`,
    path: "/sessions",
    isPhone,
    run: async (page: Page) => {
      await openChat(page);
      const summary = `${"echo one-step-of-many && ".repeat(12)}rm -rf the-part-that-was-cut-off`;
      const path = `${CODE_PATH}/apps`;
      const report = (more: object) => machine.send(JSON.stringify({ type: "sessions", sessions: [{ sessionId: "chat", name: "chat", folderName: "code", path, asks: {}, openOutputs: [], ...more }] }));
      report({ state: "needs-you", isTurnOver: false, permissionAsks: [{ id: "t1", tool: "Bash", details: [{ name: "command", text: summary }] }] });
      const allow = button(page, "Allow");
      await allow.waitFor();
      const command = page.getByText(summary, { exact: true });
      expectEqual(await command.evaluate((element: any) => element.scrollWidth <= element.clientWidth + 1 || (globalThis as any).getComputedStyle(element).display === "inline"), true, "the command isn't cut off");
      const [box, end] = [(await command.boundingBox())!, await command.evaluate((element: any) => { const range = (globalThis as any).document.createRange(); range.selectNodeContents(element); const rect = range.getBoundingClientRect(); return { right: rect.right, height: rect.height }; })];
      expectEqual(end.right <= page.viewportSize()!.width && end.height > 30 && box.height >= end.height - 1, true, `all its lines show (${JSON.stringify({ box, end })})`);
      expectEqual(await page.getByText(path, { exact: true }).first().isVisible(), true, "where it would run");
      if (isPhone) expectEqual((await page.getByText(path, { exact: true }).first().boundingBox())!.height < 30, true, "its path is on one line");
      const [denyBox, allowBox] = [(await button(page, "Deny").boundingBox())!, (await allow.boundingBox())!];
      if (isPhone) expectEqual([denyBox, allowBox].every(({ width, height }) => width >= 44 && height >= 44), true, "both are big enough to tap");
      expectEqual(denyBox.x + denyBox.width <= allowBox.x || denyBox.y + denyBox.height <= allowBox.y, true, "they don't overlap");
      await allow.click();
      await waitUntil(() => commands.some((sent) => sent.type === "answer-permission" && sent.isAllowed), "the answer");
      report({ state: "idle" });
      await allow.waitFor({ state: "detached" });
      if (!isPhone) return expectEqual(await page.getByText(path, { exact: true }).first().isVisible(), true, "the path stays");
      await button(page, "Session actions").click();
      expectEqual(await page.getByRole("menu").getByText(path, { exact: true }).isVisible(), true, "the path, in the menu");
    },
  })),
  ...[false, true].map((isPhone) => ({
    name: `a long edit shows all it replaces and adds, with Allow after it; one that can't be shown has no Allow${isPhone ? " (phone)" : ""}`,
    path: "/sessions",
    isPhone,
    run: async (page: Page) => {
      await openChat(page);
      const lines = (word: string) => Array.from({ length: 150 }, (_, line) => `  ${word} ${line} ${"wide".repeat(30)}`).join("\n");
      const [before, after] = [lines("before"), `${lines("after")}\nthe very last line`];
      const report = (more: object) => machine.send(JSON.stringify({ type: "sessions", sessions: [{ sessionId: "chat", name: "chat", folderName: "code", path: CODE_PATH, asks: {}, openOutputs: [], ...more }] }));
      const reportAsk = (details: unknown) => report({ state: "needs-you", isTurnOver: false, permissionAsks: [{ id: "t1", tool: "Edit", details }] });
      reportAsk([{ name: "file_path", text: "/work/a.ts" }, { name: "old_string", text: before }, { name: "new_string", text: after }]);
      const allow = button(page, "Allow");
      await allow.waitFor();
      const card = page.getByRole("group", { name: "Edit", exact: true });
      expectEqual(await card.locator("dt").allTextContents(), ["file_path", "Replace", "With"], "its parts");
      expectEqual(await card.locator("dd").evaluateAll((parts: any[]) => parts.map((part) => part.textContent)), ["/work/a.ts", before, after], "all of each part");
      expectEqual(await card.locator("dd").evaluateAll((parts: any[]) => parts.every((part) => part.scrollWidth <= part.clientWidth + 1 && part.scrollHeight <= part.clientHeight + 1)), true, "no part is cut off or scrolls on its own");
      const isInView = () => allow.evaluate((element: any) => { const box = element.getBoundingClientRect(); const around = element.closest(".overflow-y-auto").getBoundingClientRect(); return box.top < around.bottom && box.bottom > around.top; });
      expectEqual(await isInView(), false, "Allow isn't in view before the changes");
      const lastPart = (await card.locator("dd").last().boundingBox())!;
      expectEqual((await allow.boundingBox())!.y >= lastPart.y + lastPart.height, true, "Allow comes after all of them");
      expectEqual(await page.evaluate("document.documentElement.scrollWidth <= innerWidth"), true, "the page doesn't scroll sideways");
      expectEqual(await page.getByRole("textbox").last().isVisible(), true, "the message box stays");
      await allow.scrollIntoViewIfNeeded();
      expectEqual(await isInView(), true, "Allow can be scrolled to");

      // null: too big. undefined: a machine that doesn't send them yet.
      for (const details of [null, undefined]) {
        reportAsk(details);
        await see(page, "Talos can't show all of this, so it can't be allowed.");
        expectEqual([await allow.count(), await button(page, "Deny").count()], [0, 1], `Allow and Deny with details ${details}`);
      }
      await button(page, "Deny").click();
      await waitUntil(() => commands.some((sent) => sent.type === "answer-permission" && !sent.isAllowed), "the answer");
    },
  })),
  ...[false, true].map((isPhone) => ({
    name: `images a session shows load once each, and one that fails can be tried again${isPhone ? " (phone)" : ""}`,
    path: "/sessions",
    isPhone,
    run: async (page: Page) => {
      const session = { sessionId: "pictures", name: "pictures", folderName: "code", path: CODE_PATH, state: "idle", asks: {}, openOutputs: [] };
      const [shelfId, doorId] = [crypto.randomUUID(), crypto.randomUUID()];
      const asked: string[] = [];
      let isDoorSaved = false;
      onCommand = (command) => {
        if (command.type !== "read-image") return;
        asked.push(`${command.sessionId} ${command.imageId}`);
        const answer = command.imageId === doorId && !isDoorSaved ? { problem: "No longer saved" } : { image: { mediaType: "image/png", dataBase64: WIDE_PNG } };
        machine.send(JSON.stringify({ type: "image", requestId: command.requestId, ...answer }));
      };
      const imageEntry = (position: number, entryId: string, caption: string) => ({ kind: "output", position, entryId, outputKind: "image", fields: { path: "/x/a.png", caption } });
      const entries = [imageEntry(0, shelfId, "Shelf"), imageEntry(1, doorId, "Door")];
      machine.send(JSON.stringify({ type: "sessions", sessions: [session] }));
      machine.send(JSON.stringify({ type: "session-entries", sessionId: "pictures", entries }));
      await page.goto(`${SERVER}/sessions/atlas/pictures`);
      const isDrawn = (name: string) => page.getByRole("img", { name, exact: true }).evaluate((image) => (image as unknown as { naturalWidth: number }).naturalWidth > 0);
      await waitUntil(() => isDrawn("Shelf"), "the image to be drawn");
      await see(page, "No longer saved");
      // A new report draws the conversation again, without loading its images again.
      machine.send(JSON.stringify({ type: "sessions", sessions: [{ ...session, state: "working" }] }));
      await page.getByLabel("Working").first().waitFor();
      expectEqual(asked, [`pictures ${shelfId}`, `pictures ${doorId}`], "images asked for");
      isDoorSaved = true;
      await button(page, "Try again: Door").click();
      await waitUntil(() => isDrawn("Door"), "the image to be drawn after another try");
      expectEqual(asked.length, 3, "images asked for after another try");
      expectEqual(await page.evaluate("document.documentElement.scrollWidth <= innerWidth"), true, "nothing past the edge");
    },
  })),
  ...BOARD_CHECKS,
];

const runCheck = async ({ name, path, isPhone = false, run }: Check): Promise<boolean> => {
  [lists, started, answerStart, listDelayMs, missing, busyAtFirst, commands, onCommand] = [[], [], () => null, 0, [], null, [], () => {}];
  // A check that failed partway may have left it disconnected.
  if (machine.readyState !== WebSocket.OPEN) machine = await connectAtlas();
  reportFolders(FOLDERS);
  reportSessions();
  const context = await browser.newContext({ viewport: isPhone ? PHONE : DESKTOP, hasTouch: isPhone });
  context.setDefaultTimeout(WAIT_MS);
  await context.addCookies([{ name: "talos_session", value: adminSession, url: SERVER }]);
  // So a check can drop the page's connection.
  await context.addInitScript(`
    window.pageSockets = [];
    window.WebSocket = class extends WebSocket {
      constructor(...args) {
        super(...args);
        // Not the development server's own, which reloads the page when it drops.
        if (String(args[0]).includes("/api/sockets/")) window.pageSockets.push(this);
      }
    };
  `);
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => void errors.push(error.message));
  try {
    await page.goto(SERVER + path);
    await run(page);
    expectEqual(errors, [], "errors on the page");
    console.log(`PASS  ${name}`);
    return true;
  } catch (error) {
    console.log(`FAIL  ${name}\n      ${error instanceof Error ? error.message : error}`);
    return false;
  } finally {
    await context.close();
  }
};

// The first page load builds the page in the development server, which can
// take longer than a check waits, so it's done once before them.
const FIRST_LOAD_MS = 60_000;
const warmUp = await browser.newPage();
await warmUp.goto(`${SERVER}/machines`, { timeout: FIRST_LOAD_MS });
await warmUp.close();

// One after another: they share the machine.
const results = await CHECKS.reduce<Promise<boolean[]>>(async (done, check) => [...(await done), await runCheck(check)], Promise.resolve([]));
machine.close();
await browser.close();
const passedCount = results.filter(Boolean).length;
console.log(`\n${passedCount}/${results.length} passed`);
process.exit(passedCount === results.length ? 0 : 1);
