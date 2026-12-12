// Takes every screen of the page, under fixed names, into docs/screenshots/.
// Run with `make screenshots`, which starts and stops the throwaway server.
import { mkdir } from "node:fs/promises";
import { chromium, type Page } from "playwright-core";
import { DESKTOP, MADE_UP_ACCOUNTS, MANAGER_SESSION_ID, PHONE, SERVER, SESSION_COOKIE, addMadeUpBoard, adminSession, connectMachine, pairMachine, postJson, type MadeUpAnswer } from "./made-up";

const OUT_FOLDER = new URL("../../docs/screenshots/", import.meta.url).pathname;
const SETTLE_MS = 800;

const browser = await chromium.launch();
await mkdir(OUT_FOLDER, { recursive: true });

type Shot = {
  name: string;
  path: string;
  signedIn?: boolean;
  dark?: boolean;
  viewport?: { width: number; height: number };
  before?: (page: Page) => Promise<void>;
};

const takeShot = async ({ name, path, signedIn = true, dark = false, viewport = DESKTOP, before }: Shot) => {
  const context = await browser.newContext({ viewport, colorScheme: dark ? "dark" : "light" });
  if (signedIn) await context.addCookies([{ name: SESSION_COOKIE, value: adminSession, url: SERVER }]);
  const page = await context.newPage();
  await page.goto(SERVER + path);
  await page.waitForTimeout(SETTLE_MS);
  if (before) await before(page);
  await page.screenshot({ path: `${OUT_FOLDER}${name}.png` });
  await context.close();
  console.log(`  ${name}.png`);
};

const clickButton = (label: string) => async (page: Page) => {
  await page.getByRole("button", { name: label, exact: true }).click();
  await page.waitForTimeout(SETTLE_MS / 2);
};

const chooseAction = (menu: string, action: string) => async (page: Page) => {
  await clickButton(menu)(page);
  await page.getByRole("menuitem", { name: action, exact: true }).click();
  await page.waitForTimeout(SETTLE_MS / 2);
};

console.log("screenshots:");
await takeShot({ name: "sign-in", path: "/machines", signedIn: false });
await takeShot({ name: "sign-in-closed", path: "/machines?signIn=closed", signedIn: false });
await takeShot({ name: "machines-empty", path: "/machines" });

// atlas's folders, as its talos would list them. A name with no list is empty.
const FOLDER_TREE: Record<string, object> = {
  "": { names: [".github", "docs", "talos", "talos-server", "talos-shared", "talos-web"], hasMore: false },
  "talos-web": { names: ["src"], hasMore: false },
  "talos-web/src": { names: ["components", "hooks", "icons", "styles", "tests"], hasMore: false },
  "talos-web/src/components": { names: ["blocks", "dashboard", "ui"], hasMore: false },
  "talos-web/src/components/ui": { names: ["button", "dialog", "input", "sidebar", "tooltip"], hasMore: false },
  docs: { names: Array.from({ length: 500 }, (_, index) => `package-${index + 1}`), hasMore: true },
  talos: { problem: "unreadable" },
};
const answerAsAtlas: MadeUpAnswer = (request, socket) => {
  if (request.type === "list-subfolders") return { type: "subfolders", ...(FOLDER_TREE[request.place.subfolderPath.join("/")] ?? { names: [], hasMore: false }) };
  const { sessionId, name } = request;
  if (name !== "ready") return { type: "start-failed", problem: "slow" };
  socket.send(JSON.stringify({ type: "sessions", sessions: [{ sessionId, name, folderName: "talos", path: "/Users/joe/code/talos", state: "idle", asks: {}, openOutputs: [] }] }));
  return { type: "session-started", sessionId };
};

// The image a session shows: the first screenshot, taken above.
const shownImage = Buffer.from(await Bun.file(`${OUT_FOLDER}sign-in.png`).arrayBuffer()).toString("base64");

// A fixed time, so the loop's times are the same in every screenshot.
const HOUR_MS = 60 * 60 * 1000;
const LOOP_START_MS = new Date("2026-11-30T09:00").getTime();
const atlasKey = await pairMachine("atlas");
const sparkKey = await pairMachine("spark");
const atlas = await connectMachine(
  atlasKey,
  [
    { folderName: "talos", path: "/Users/joe/code/talos" },
    { folderName: "website", path: "/Users/joe/code/website" },
    // Inside talos, so it's in talos's column, with its mark.
    { folderName: "web", path: "/Users/joe/code/talos/talos-web" },
  ],
  [
    {
      sessionId: "fix-login",
      name: "Fix login",
      folderName: "talos",
      path: "/Users/joe/code/talos/talos-web/src",
      state: "idle",
      asks: { status: { state: "answered", atMs: 1, latest: { state: "done", note: "Fixed sign-in; tests pass." } } },
      context: { usedTokens: 212_000, maxTokens: 1_000_000 },
      handoffSettings: { isAuto: true, warnPercent: 60, autoPercent: 80, timing: "after-task" },
      openOutputs: [],
      replyLevel: 5,
      account: "personal",
      loop: {
        message: { text: "Check the build, and fix it if it's broken" },
        schedule: "0 * * * *",
        limit: { runs: 24 },
        startedAtMs: LOOP_START_MS,
        sentRuns: 2,
        hasEnded: false,
        nextRunMs: LOOP_START_MS + 4 * HOUR_MS,
        recentRuns: [
          { atMs: LOOP_START_MS + HOUR_MS, outcome: "sent" },
          { atMs: LOOP_START_MS + 2 * HOUR_MS, outcome: "skipped", reason: "busy" },
          { atMs: LOOP_START_MS + 3 * HOUR_MS, outcome: "sent" },
        ],
      },
    },
    {
      sessionId: "new-homepage",
      name: "New homepage",
      folderName: "website",
      path: "/Users/joe/code/website",
      state: "working",
      asks: { status: { state: "answered", atMs: 1, latest: { state: "working", note: "Laying out the hero section." } } },
      openOutputs: [],
      replyLevel: 5,
      link: "linked",
      isSelfStarted: true,
      waitingMessages: [{ id: "w1", text: "Use the blue from the logo for the buttons" }],
      context: { usedTokens: 684_000, maxTokens: 1_000_000 },
      handoffSettings: { isAuto: true, warnPercent: 60, autoPercent: 80, timing: "after-task" },
    },
    {
      sessionId: "handing-off",
      name: "Handing off",
      folderName: "website",
      path: "/Users/joe/code/website",
      state: "working",
      asks: {},
      openOutputs: [],
      context: { usedTokens: 812_000, maxTokens: 1_000_000 },
      handoff: "writing",
      handoffSettings: { isAuto: true, warnPercent: 60, autoPercent: 80, timing: "after-task" },
    },
    {
      sessionId: "levels",
      name: "Reply levels",
      folderName: "website",
      path: "/Users/joe/code/website",
      state: "idle",
      asks: {},
      openOutputs: [],
      replyLevel: 5,
      latestOutputs: {
        progress: {
          id: "9c1d9f3e-2b4a-4c6d-8e0f-a1b2c3d4e5f6",
          atMs: LOOP_START_MS,
          fields: {
            bars: [
              { label: "Level 1", done: 79, doing: 0, total: 79 },
              { label: "Level 2 dev", done: 36, doing: 20, total: 66 },
              { label: "Level 2 proof", done: 4, doing: 33, total: 66 },
            ],
            counts: [
              { label: "going", count: 9 },
              { label: "waiting", count: 3 },
            ],
            notes: [
              { label: "Did", text: "Merged #647 and #645" },
              { label: "Next", text: "Merge #640 when its tests pass" },
            ],
          },
        },
      },
    },
    {
      sessionId: "migrate",
      name: "Migrate the DB",
      folderName: "talos",
      path: "/Users/joe/code/talos",
      state: "needs-you",
      asks: {},
      openOutputs: [],
      replyLevel: 5,
      isTurnOver: false,
      link: "linked",
      permissionAsks: [{ id: "toolu_1", tool: "Bash", details: [{ name: "command", text: "bun run migrate --apply" }, { name: "description", text: "Apply the migration" }] }],
    },
    {
      sessionId: "retry",
      name: "Retry",
      folderName: "talos",
      path: "/Users/joe/code/talos",
      state: "needs-you",
      asks: {},
      openOutputs: [],
      replyLevel: 5,
      isTurnOver: false,
      link: "linked",
      permissionAsks: [
        {
          id: "toolu_3",
          tool: "Edit",
          details: [
            { name: "file_path", text: "/Users/joe/code/talos/src/retry.ts" },
            { name: "old_string", text: "const retry = async () => {\n  await connect();\n};" },
            { name: "new_string", text: "const retry = async () => {\n  await Bun.sleep(WAIT_MS);\n  await connect();\n};" },
            { name: "replace_all", text: "false" },
          ],
        },
        { id: "toolu_4", tool: "Write", details: null },
      ],
    },
    {
      sessionId: "shelf",
      name: "Shelf",
      folderName: "website",
      path: "/Users/joe/code/website",
      state: "needs-you",
      asks: {},
      openOutputs: [],
      replyLevel: 5,
      isTurnOver: false,
      link: "linked",
      permissionAsks: [
        {
          id: "toolu_2",
          tool: "AskUserQuestion",
          details: null,
          questions: [
            {
              question: "How should the shelf attach?",
              header: "Mount",
              options: [
                { label: "Screws", description: "Strongest, but needs holes" },
                { label: "Hooks", description: "Lifts off the rail" },
              ],
              multiSelect: false,
            },
          ],
        },
      ],
    },
    // The made-up board's running manager.
    {
      sessionId: MANAGER_SESSION_ID,
      name: "Triage",
      folderName: "talos",
      path: "/Users/joe/code/talos",
      state: "working",
      asks: {},
      openOutputs: [],
      manager: "triage",
    },
    {
      sessionId: "cleanup",
      name: "Clean up",
      folderName: "talos",
      path: "/Users/joe/code/talos",
      state: "idle",
      asks: {},
      openOutputs: [],
      replyLevel: 5,
      link: "lost",
    },
    {
      sessionId: "deploy",
      name: "Deploy @ prod",
      folderName: "talos",
      path: "/Users/joe/code/talos",
      state: "needs-you",
      asks: {},
      openOutputs: [
        {
          id: "5a0e2c1b-7d3f-4a6e-9b8c-1d2e3f4a5b6c",
          kind: "decision",
          fields: { question: "Deploy to staging first, or straight to production?", choices: ["Staging first", "Production"] },
          atMs: 1,
        },
      ],
    },
  ],
  [
    {
      sessionId: "fix-login",
      entries: [
        { kind: "prompt", position: 0, entryId: "p1", text: "Why does sign-in fail after the session expires?", imageCount: 0 },
        { kind: "tool", position: 0, entryId: "t1", toolName: "Read", summary: "talos-server/src/auth-routes.ts", outcome: "done" },
        { kind: "tool", position: 0, entryId: "t2", toolName: "Grep", summary: "signInState", outcome: "done" },
        {
          kind: "text",
          position: 0,
          entryId: "x1",
          text: "The page keeps the **old session cookie**, so `/api/auth/me` returns 401 and the page sends you to GitHub, but the callback finds no sign-in state cookie.\n\nI changed the sign-in route to set a fresh state cookie every time. Want me to add a test for it?\n\n```ts\nheaders.append(\"Set-Cookie\", newStateCookie());\n```",
        },
        { kind: "prompt", position: 0, entryId: "p2", text: "/tdd add the test", imageCount: 1 },
        { kind: "tool", position: 0, entryId: "t3", toolName: "Edit", summary: "talos-server/src/tests/auth/session.test.ts", outcome: "done" },
        { kind: "tool", position: 0, entryId: "t4", toolName: "Bash", summary: "Run the server tests", outcome: "failed" },
        { kind: "tool", position: 0, entryId: "t5", toolName: "Bash", summary: "Run the server tests again", outcome: "running" },
      ],
    },
    {
      sessionId: "deploy",
      entries: [
        { kind: "prompt", position: 0, entryId: "d-p1", text: "Ship the sign-in fix", imageCount: 0 },
        { kind: "dropped", position: 0, entryId: "d-x1", droppedKind: "text", reason: "too long or malformed" },
        {
          kind: "output",
          position: 0,
          entryId: "5a0e2c1b-7d3f-4a6e-9b8c-1d2e3f4a5b6c",
          outputKind: "decision",
          fields: { question: "Deploy to staging first, or straight to production?", choices: ["Staging first", "Production"] },
        },
      ],
    },
    {
      sessionId: "cleanup",
      entries: [
        { kind: "prompt", position: 0, entryId: "c-p1", text: "Can you show me the sign-in page?", imageCount: 0 },
        { kind: "output", position: 0, entryId: "7c1d9f3e-2b4a-4c6d-8e0f-a1b2c3d4e5f6", outputKind: "image", fields: { path: "/Users/joe/code/talos/sign-in.png", caption: "The sign-in page" } },
      ],
    },
  ],
  answerAsAtlas,
  (command) => {
    if (command.type !== "read-image") return;
    atlas.send(JSON.stringify({ type: "image", requestId: command.requestId, image: { mediaType: "image/png", dataBase64: shownImage } }));
  },
  [
    { path: "/Users/joe/code/talos/talos-web/src", startedAtMs: 3 },
    { path: "/Users/joe/code/website", startedAtMs: 2 },
    { path: "/Users/joe/code/talos/docs", startedAtMs: 1 },
  ],
);
const spark = await connectMachine(sparkKey, [{ folderName: "archive", path: "/home/joe/archive" }]);
await Bun.sleep(SETTLE_MS);
spark.close();

await takeShot({ name: "machines", path: "/machines", before: clickButton("Ping all") });
await takeShot({ name: "machines-dark", path: "/machines", dark: true });
await takeShot({ name: "machines-phone", path: "/machines", viewport: PHONE });
// Once atlas reports its Claude accounts, its row shows their usage.
atlas.send(JSON.stringify({ type: "accounts", accounts: MADE_UP_ACCOUNTS }));
await Bun.sleep(SETTLE_MS);
await takeShot({ name: "machines-accounts", path: "/machines" });
await takeShot({ name: "machines-accounts-phone", path: "/machines", viewport: PHONE });
await takeShot({ name: "machines-accounts-phone-dark", path: "/machines", viewport: PHONE, dark: true });
await takeShot({ name: "pair-machine-dialog", path: "/machines", before: clickButton("Pair a machine") });
// A machine waiting to pair: once its code is entered, the dialog says to
// confirm on it.
const { userCode: waitingCode } = await postJson("/api/pair/start", { machineName: "laptop" });
await takeShot({
  name: "pair-machine-confirm",
  path: "/machines",
  before: async (page) => {
    await clickButton("Pair a machine")(page);
    await page.getByPlaceholder("ABCD-EFGH").fill(waitingCode);
    await clickButton("Pair")(page);
  },
});
await takeShot({ name: "rename-machine-dialog", path: "/machines", before: chooseAction("atlas actions", "Rename") });
await takeShot({ name: "folders", path: "/folders" });
await takeShot({ name: "folders-recent", path: "/folders", before: async (page) => {
  await page.getByRole("tab", { name: "Recent" }).click();
  await page.waitForTimeout(SETTLE_MS / 2);
} });
await takeShot({ name: "folders-dark", path: "/folders", dark: true });
await takeShot({ name: "rename-folder-dialog", path: "/folders/atlas/talos", before: clickButton("Rename talos") });
await takeShot({ name: "folders-phone", path: "/folders", viewport: PHONE });
const DEEP_FOLDER = "/folders/atlas/talos/talos-web/src";
await takeShot({ name: "folder", path: DEEP_FOLDER });
await takeShot({ name: "folder-dark", path: DEEP_FOLDER, dark: true });
await takeShot({ name: "folder-phone", path: DEEP_FOLDER, viewport: PHONE });
// More columns than fit, so they shift to show the newest.
const DEEPER_FOLDER = `${DEEP_FOLDER}/components/ui`;
await takeShot({ name: "folder-deep", path: DEEPER_FOLDER });
await takeShot({ name: "folder-deep-phone", path: DEEPER_FOLDER, viewport: PHONE, dark: true });
await takeShot({ name: "folder-deep-back", path: DEEPER_FOLDER, before: clickButton("Columns before") });
// A nested folder's own address, shown as its chain from talos.
await takeShot({ name: "folder-nested", path: "/folders/atlas/web/src", dark: true });
await takeShot({ name: "folder-empty", path: `${DEEP_FOLDER}/hooks` });
await takeShot({ name: "folder-long", path: "/folders/atlas/talos/docs" });
await takeShot({ name: "folder-error", path: "/folders/atlas/talos/talos" });
await takeShot({ name: "folder-missing", path: "/folders/atlas/nowhere" });
await takeShot({ name: "folder-offline", path: "/folders/spark/archive" });
await takeShot({ name: "folder-start-dialog", path: DEEP_FOLDER, before: clickButton("Start a session") });
await takeShot({
  name: "folder-start-failed",
  path: DEEP_FOLDER,
  viewport: PHONE,
  before: async (page) => {
    await clickButton("Start a session")(page);
    await clickButton("Start")(page);
  },
});
await takeShot({ name: "sessions", path: "/sessions" });
await takeShot({ name: "sessions-dark", path: "/sessions", dark: true });
await takeShot({ name: "sessions-phone", path: "/sessions", viewport: PHONE });
await takeShot({ name: "sessions-menu", path: "/sessions", viewport: PHONE, before: clickButton("Fix login actions") });
await takeShot({ name: "stop-session-dialog", path: "/sessions", viewport: PHONE, before: chooseAction("Fix login actions", "Stop") });
await takeShot({ name: "rename-session-dialog", path: "/sessions/atlas/fix-login", before: chooseAction("Session actions", "Rename") });
await takeShot({ name: "start-session-dialog", path: "/sessions", before: clickButton("Start a session") });
await takeShot({ name: "session", path: "/sessions/atlas/fix-login" });
await takeShot({ name: "session-dark", path: "/sessions/atlas/fix-login", dark: true });
await takeShot({ name: "session-phone", path: "/sessions/atlas/new-homepage", viewport: PHONE });
await takeShot({ name: "session-decision", path: "/sessions/atlas/deploy" });
await takeShot({ name: "session-working", path: "/sessions/atlas/new-homepage" });
await takeShot({ name: "session-handoff", path: "/sessions/atlas/new-homepage", before: clickButton("Context 68%") });
await takeShot({ name: "session-handing-off", path: "/sessions/atlas/handing-off", viewport: PHONE });
await takeShot({ name: "session-loop", path: "/sessions/atlas/fix-login", before: clickButton("Loop, running") });
await takeShot({ name: "session-image", path: "/sessions/atlas/cleanup", viewport: PHONE });
await takeShot({ name: "session-permission", path: "/sessions/atlas/migrate" });
await takeShot({ name: "session-permission-phone", path: "/sessions/atlas/migrate", viewport: PHONE });
await takeShot({ name: "session-permission-edit", path: "/sessions/atlas/retry" });
await takeShot({ name: "session-permission-edit-phone", path: "/sessions/atlas/retry", viewport: PHONE, dark: true });
await takeShot({ name: "session-reply-length", path: "/sessions/atlas/levels", viewport: PHONE, before: clickButton("Reply length 5") });
await takeShot({ name: "session-progress", path: "/sessions/atlas/levels", viewport: PHONE });
await takeShot({ name: "session-questions", path: "/sessions/atlas/shelf", viewport: PHONE });
await takeShot({ name: "session-progress-desktop", path: "/sessions/atlas/levels" });
await takeShot({ name: "session-text-size", path: "/sessions/atlas/fix-login", before: async (page) => {
  await clickButton("Text size")(page);
  await clickButton("Bigger")(page);
  await clickButton("Bigger")(page);
} });
// Sessions opened before in this browser, newest first; the list opens on the one before.
const visited = ["fix-login", "deploy", "new-homepage", "levels"].map((sessionId) => ({ machineName: "atlas", sessionId }));
const withVisited = async (page: Page) => {
  await page.evaluate((list) => localStorage.setItem("talos-recent-sessions", JSON.stringify(list)), visited);
  await page.reload();
  await page.waitForTimeout(SETTLE_MS);
};
await takeShot({ name: "session-quick-switch", path: "/sessions/atlas/fix-login", before: async (page) => {
  await withVisited(page);
  await clickButton("Switch session")(page);
  await clickButton("Switch session")(page);
} });
await takeShot({ name: "session-quick-switch-phone", path: "/sessions/atlas/fix-login", viewport: PHONE, dark: true, before: async (page) => {
  await withVisited(page);
  await clickButton("Switch session")(page);
} });
await takeShot({ name: "settings", path: "/settings" });

await takeShot({ name: "boards-empty", path: "/boards" });
await addMadeUpBoard("inbox");
await takeShot({ name: "boards", path: "/boards" });
await takeShot({ name: "boards-phone", path: "/boards", viewport: PHONE, dark: true });
const BOARD = "/boards/inbox";
await takeShot({ name: "board", path: BOARD });
await takeShot({ name: "board-full", path: BOARD, before: (page) => page.setViewportSize({ width: DESKTOP.width, height: 2000 }) });
await takeShot({ name: "board-dark", path: BOARD, dark: true });
await takeShot({ name: "board-phone", path: BOARD, viewport: PHONE });
await takeShot({ name: "board-phone-managers", path: BOARD, viewport: PHONE, dark: true, before: (page) => page.getByRole("region", { name: "Managers" }).scrollIntoViewIfNeeded() });
await takeShot({ name: "board-held", path: BOARD, viewport: PHONE, before: async (page) => {
  await page.getByRole("region", { name: "send" }).scrollIntoViewIfNeeded();
  await clickButton("Held")(page);
} });
await takeShot({ name: "board-reject-dialog", path: BOARD, viewport: PHONE, before: clickButton("Reject") });
await takeShot({ name: "board-accept-dialog", path: BOARD, before: clickButton("Accept") });
await takeShot({ name: "board-answer-dialog", path: BOARD, viewport: PHONE, before: async (page) => {
  await page.getByLabel("Jo's kettle is past its warranty by a week. Refund in full anyway?").fill("Yes, in full");
  await clickButton("Answer q1")(page);
} });
await takeShot({ name: "board-stop-manager-dialog", path: BOARD, before: clickButton("Stop triage") });
await takeShot({ name: "board-task", path: `${BOARD}/T2` });
await takeShot({ name: "board-task-dark", path: `${BOARD}/T2`, dark: true });
await takeShot({ name: "board-task-phone", path: `${BOARD}/T2`, viewport: PHONE });
await takeShot({ name: "board-go-ahead-dialog", path: `${BOARD}/T2`, viewport: PHONE, before: clickButton("Go ahead") });
await takeShot({ name: "board-task-held", path: `${BOARD}/T3`, viewport: PHONE });
await takeShot({ name: "board-release-dialog", path: `${BOARD}/T3`, before: clickButton("Release") });
await takeShot({ name: "board-task-ticks", path: `${BOARD}/T7`, viewport: PHONE, dark: true });
await takeShot({ name: "board-tick-dialog", path: `${BOARD}/T7`, before: clickButton("Tick R1") });
await takeShot({ name: "board-task-parent", path: `${BOARD}/T4` });
// Last, because it replaces atlas's sessions.
await takeShot({
  name: "folder-start-ready",
  path: DEEP_FOLDER,
  before: async (page) => {
    await clickButton("Start a session")(page);
    await page.getByLabel("Session name").fill("ready");
    await clickButton("Start")(page);
  },
});

atlas.close();
await browser.close();
