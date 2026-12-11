// The app itself (see app-view.ts): which page is open, what this machine says,
// and what each key and row does. It changes nothing on its own: every action
// is the talos command's own code, asking its questions in here.
import type { CliRenderer, KeyEvent } from "@opentui/core";
import { LIMITS, type AccountsShown, type Folder, type FolderPlace, type HandoffSettings, type LoopShown, type RecentFolder } from "talos-shared";
import { askChoice, askText, askYesNo, talkThrough, tell, type Choice, type Talk } from "../ask";
import { leftRunning, runAttach } from "../attach";
import { describeError } from "../cli";
import type { FolderCommand } from "../commands";
import { createTextStyles, enableCopy } from "../screen-text";
import type { StatusFacts } from "../service";
import { showPath } from "../show-path";
import type { RunnerEvent, SessionSummary, SessionsConnection } from "../talos-sessions";
import { createAppScreen } from "./app-screen";
import {
  SECTIONS,
  connectionParts,
  folderItems,
  hintsFor,
  machineItems,
  moveChoice,
  parentOf,
  placeItems,
  placeText,
  rowId,
  sectionOf,
  sessionItems,
  titleOf,
  updateWarning,
  type Item,
  type Listing,
  type MachineAction,
  type Page,
  type Row,
  type Section,
} from "./app-view";
import { createDialog } from "./dialog";
import { createDrafts } from "./drafts";

const REFRESH_MS = 5_000;
const FOLLOW_AGAIN_MS = 2_000;
const PAGE_ROWS = 8;

// What the app uses of talos, passed in so a test never touches a real machine.
export type AppMachine = {
  sessions: SessionsConnection;
  readFolders: () => Promise<Folder[]>;
  readRecentFolders: () => Promise<RecentFolder[]>;
  readLoops: () => Promise<Record<string, LoopShown>>;
  // Null with no accounts saved.
  readAccounts: () => Promise<{ shown: AccountsShown; sessionAccounts: Record<string, string> } | null>;
  loopSessionIds: () => Promise<string[]>;
  readStatus: () => Promise<StatusFacts>;
  listPlace: (place: FolderPlace, after?: string) => Promise<Listing>;
  // The lines so far, then each new one, until it's stopped.
  followLog: (isRunner: boolean, onLines: (lines: string[]) => void) => () => void;
  startSession: (path: string, name: string | undefined) => Promise<string>;
  changeFolder: (command: FolderCommand) => Promise<void>;
  openSessionMenu: (sessionId: string) => Promise<string | null>;
  openHandoffMenu: () => Promise<string | null>;
  startService: () => void;
  stopService: () => void;
  openPage: () => void;
  // Why this copy can't be updated here, or null.
  updateProblem: () => string | null;
};

// update: leave, then update. It replaces the code the app is running.
export type AppEnd = "quit" | "update";

export const runApp = async (renderer: CliRenderer, machine: AppMachine, { isColored }: { isColored: boolean }): Promise<AppEnd> => {
  const styles = createTextStyles(renderer, isColored);
  const { sessions: connection } = machine;

  let page: Page = { kind: "sessions" };
  let sessions: SessionSummary[] | null = null;
  const nameOf = (sessionId: string): string => sessions?.find((session) => session.sessionId === sessionId)?.name ?? sessionId;
  let folders: Folder[] | null = null;
  let recent: RecentFolder[] = [];
  let loops: Record<string, LoopShown> = {};
  let facts: StatusFacts | null = null;
  let handoff: HandoffSettings | null = null;
  let accounts: Awaited<ReturnType<AppMachine["readAccounts"]>> = null;
  let listing: Listing | null = null;
  let notice: { text: string; isProblem: boolean } | null = null;
  // Why the last read failed. It goes once one works.
  let readProblem: string | null = null;
  // The row chosen on each page, by its title.
  const chosenIds = new Map<string, string>();
  const drafts = createDrafts();
  const sentIds = new Set<string>();
  let hasEnded = false;
  let leavePage = () => {};
  let stopFollowing = () => {};

  let end = (_how: AppEnd): void => {};
  const ended = new Promise<AppEnd>((resolve) => {
    end = resolve;
  });
  // A signal, like the SSH connection closing, ends the screen by itself.
  renderer.once("destroy", () => end("quit"));

  const itemsOfPage = (): readonly Item[] => {
    if (page.kind === "sessions") return sessionItems({ sessions, folders: folders ?? [], loops, ...(accounts && { sessionAccounts: accounts.sessionAccounts }) });
    if (page.kind === "folders") return folderItems(folders, recent);
    if (page.kind === "folder") return placeItems(page.place, listing);
    return page.kind === "machine" ? machineItems(facts, handoff, accounts?.shown ?? null, Date.now()) : [];
  };
  const rowsOf = (items: readonly Item[]): Row[] => items.filter((item): item is Row => item.kind === "row");
  // The row chosen before, or the first if it's gone.
  const chosenRow = (rows: readonly Row[]): Row | undefined => rows.find((row) => rowId(row) === chosenIds.get(titleOf(page))) ?? rows[0];

  const screen = createAppScreen(renderer, styles, {
    onSection: (section) => isFree() && go({ kind: section }),
    onRow: (row) => isFree() && choose(row),
  });
  const dialog = createDialog(renderer, styles);

  const draw = () => {
    if (hasEnded || renderer.isDestroyed) return;
    const items = itemsOfPage();
    const chosen = chosenRow(rowsOf(items));
    screen.show({
      section: sectionOf(page),
      title: titleOf(page, sessions ?? []),
      machineName: facts?.machineName ?? "",
      connection: facts ? connectionParts(facts) : [],
      view: page.kind === "session" ? "chat" : page.kind === "logs" ? "log" : "list",
      items,
      chosenId: chosen ? rowId(chosen) : null,
      notice: notice ?? (readProblem ? { text: readProblem, isProblem: true } : null),
      hints: hintsFor(page),
    });
  };
  const show = (text: string | null, isProblem = false) => {
    notice = text ? { text, isProblem } : null;
    draw();
  };

  // One action at a time. What it says before a question is part of that
  // question. What it says after its last one is shown once it's done.
  let isActing = false;
  let said: string[] = [];
  let saidInQuestion = 0;
  let readDetails: string | null = null;
  const isFree = () => !isActing && !dialog.isOpen();

  const askInApp = async (ask: (shared: { details: string; hasReadDetails: boolean }) => ReturnType<typeof dialog.ask>) => {
    // Nothing more is asked once the app closes: not here, and not in the
    // terminal it leaves, where a key typed next would answer it.
    if (hasEnded) return null;
    const details = said.join("\n");
    saidInQuestion = said.length;
    const answer = await ask({ details, hasReadDetails: readDetails === details });
    if (answer !== null) readDetails = details;
    return answer;
  };
  const add = (text: string) => void said.push(text);
  const talk: Talk = {
    isPersonThere: () => true,
    askYesNo: async (message, initialValue, { active = "Yes", inactive = "No" }) => {
      const choices = [{ label: active }, { label: inactive }];
      return (await askInApp((shared) => dialog.ask({ ...shared, kind: "choice", message, choices, initial: initialValue ? 0 : 1 }))) === 0;
    },
    askChoice: async <T>(message: string, choices: readonly Choice<T>[]) => {
      const picked = await askInApp((shared) => dialog.ask({ ...shared, kind: "choice", message, choices, initial: 0 }));
      return typeof picked === "number" ? choices[picked]!.value : null;
    },
    askText: async (message, initialValue, problemWith) => {
      const typed = await askInApp((shared) => dialog.ask({ ...shared, kind: "text", message, initialValue, problemWith }));
      return typeof typed === "string" ? typed : null;
    },
    say: add,
    tell: add,
    showDetails: (details, title) => add(`${title}\n\n${details}`),
  };
  const stopTalking = talkThrough(talk);

  // Anything longer than a line, like the sessions still running in a folder
  // that was removed, waits to be read.
  const showSaid = async (lines: readonly string[]) => {
    const text = lines.join("\n").trim();
    if (!text.includes("\n")) return show(text || null);
    await dialog.ask({ kind: "choice", details: "", message: text, hasReadDetails: false, choices: [{ label: "OK" }], initial: 0 });
  };
  let acting: Promise<void> = Promise.resolve();
  type Work = () => Promise<string | null | void> | string | null | void;
  const act = (work: Work): Promise<void> => (isActing || hasEnded ? Promise.resolve() : (acting = run(work)));
  const run = async (work: Work): Promise<void> => {
    isActing = true;
    said = [];
    saidInQuestion = 0;
    readDetails = null;
    show(null);
    try {
      const result = await work();
      if (hasEnded) return;
      await showSaid([...said.slice(saidInQuestion), ...(result ? [result] : [])]);
    } catch (error) {
      if (!hasEnded) show(describeError(error, false).text, true);
    } finally {
      isActing = false;
      void refresh();
    }
  };

  // What the page shows, read again after every change. A read that fails says
  // so, and leaves what was there.
  const refresh = async (): Promise<void> => {
    if (hasEnded) return;
    const problems: string[] = [];
    const keep = <T>(read: Promise<T>, save: (value: T) => void) => read.then(save, (error: unknown) => void problems.push(describeError(error, false).text));
    await Promise.all([
      keep(machine.readFolders(), (read) => void (folders = read)),
      keep(machine.readRecentFolders(), (read) => void (recent = read)),
      keep(machine.readLoops(), (read) => void (loops = read)),
      keep(machine.readAccounts(), (read) => void (accounts = read)),
      keep(machine.readStatus(), (read) => void (facts = read)),
      ...(page.kind === "machine" && sessions !== null && facts?.sessionCount !== null && facts !== null
        ? [keep(connection.handoffSettings(), (read) => void (handoff = read))]
        : []),
    ]);
    readProblem = problems[0] ?? null;
    draw();
  };

  const listPlace = async (place: FolderPlace, after?: string) => {
    const before = after !== undefined && listing && "names" in listing ? listing.names : [];
    const listed = await machine.listPlace(place, after);
    // Another page was opened meanwhile.
    if (page.kind !== "folder" || page.place !== place) return;
    listing = "names" in listed ? { ...listed, names: [...before, ...listed.names] } : listed;
    draw();
  };
  const openLog = (isRunner: boolean) => {
    screen.clearLog();
    leavePage = machine.followLog(isRunner, (lines) => !hasEnded && screen.addLogLines(lines));
  };
  const openChat = async (sessionId: string) => {
    const controller = new AbortController();
    leavePage = () => controller.abort();
    const openMenu = async (name: string) => {
      await act(() => machine.openSessionMenu(name));
      return null;
    };
    const place = { parent: screen.chat, isPaused: () => dialog.isOpen(), signal: controller.signal, drafts, sentIds };
    const why = await runAttach(renderer, connection, sessionId, { isColored, openMenu, place });
    if (controller.signal.aborted || hasEnded) return;
    go({ kind: "sessions" });
    if (why !== leftRunning(nameOf(sessionId))) show(why);
  };

  const go = (next: Page): void => {
    const leave = leavePage;
    leavePage = () => {};
    leave();
    page = next;
    listing = null;
    notice = null;
    draw();
    if (next.kind === "folder") void listPlace(next.place);
    if (next.kind === "logs") openLog(next.isRunner);
    if (next.kind === "session") void openChat(next.sessionId);
    if (next.kind === "machine") void refresh();
  };

  const startIn = (path: string) =>
    act(async () => {
      const name = await askText("Name (empty: its folder's name)", "", (typed) => (typed.length <= LIMITS.maxNameTextLength ? null : "a shorter name"));
      if (name === null) return;
      const sessionId = await machine.startSession(path, name.trim() || undefined);
      // Its page says it started.
      said = [];
      go({ kind: "session", sessionId });
    });

  // Where to start: recent folders first, as on the page, or any other path.
  const chooseStart = async () => {
    const known = folders ?? [];
    const paths = [...new Set([...recent.map(({ path }) => path), ...known.map(({ path }) => path)])];
    const choices: Choice<string | null>[] = [...paths.map((path) => ({ value: path, label: placeText(known, path), hint: showPath(path) })), { value: "", label: "Another folder" }];
    let path: string | null = null;
    await act(async () => {
      path = await askChoice("Start a session in", choices);
      if (path === "") path = await askText("Folder", "~/", (typed) => (typed.trim() ? null : "type a folder's path"));
    });
    if (path) await startIn(path);
  };

  const addFolder = () =>
    act(async () => {
      const path = await askText("Folder to allow", "~/", (typed) => (typed.trim() ? null : "type a folder's path"));
      if (path !== null) await machine.changeFolder({ name: "folders-add", path: path.trim() });
    });

  const openFolderMenu = async (folder: Folder) => {
    type FolderAction = "start" | "rename" | "files" | "remove";
    let chosen: FolderAction | null = null;
    await act(async () => {
      chosen = await askChoice<FolderAction>(folder.folderName, [
        { value: "start", label: "Start a session" },
        { value: "rename", label: "Rename" },
        { value: "files", label: folder.allowsFiles ? "Turn file access off" : "Turn file access on", hint: "for loops set on the page" },
        { value: "remove", label: "Remove", hint: "stop allowing it" },
      ]);
      if (chosen === "rename") {
        const newName = await askText("New name", folder.folderName, (typed) => (typed.trim() ? null : "type a name"));
        if (newName !== null) await machine.changeFolder({ name: "folders-rename", folderName: folder.folderName, newName: newName.trim() });
      }
      if (chosen === "files") await machine.changeFolder({ name: "folders-files", nameOrPath: folder.path, isOn: !folder.allowsFiles });
      // By its name, so it asks first.
      if (chosen === "remove") await machine.changeFolder({ name: "folders-remove", nameOrPath: folder.folderName });
    });
    if (chosen === "start") await startIn(folder.path);
  };

  const confirmUpdate = async () => {
    const problem = machine.updateProblem();
    if (problem) return problem;
    // Read now, not from the list on screen, which may be behind.
    const isRunning = await connection.isRunning();
    const running = isRunning ? await connection.sessions().catch(() => null) : [];
    const loopSessionIds = await machine.loopSessionIds().catch(() => null);
    tell(updateWarning(running && running.map(({ sessionId, name }) => ({ id: sessionId, name })), loopSessionIds));
    if (await askYesNo("Update talos? This app closes first.", false, { active: "Update", inactive: "Cancel" })) end("update");
    return null;
  };
  const stopInBackground = async () => {
    tell("The page can't reach this machine until talos starts again: at the next login, or from here. Sessions keep running.");
    if (await askYesNo("Stop talos in the background?", false, { active: "Stop", inactive: "Cancel" })) machine.stopService();
  };
  const MACHINE_WORK: Record<MachineAction, () => void> = {
    logs: () => go({ kind: "logs", isRunner: false }),
    "runner-logs": () => go({ kind: "logs", isRunner: true }),
    handoff: () => void act(machine.openHandoffMenu),
    "service-start": () => void act(machine.startService),
    "service-stop": () => void act(stopInBackground),
    update: () => void act(confirmUpdate),
    open: () => void act(machine.openPage),
  };

  const choose = (row: Row): void => {
    chosenIds.set(titleOf(page), rowId(row));
    const { target } = row;
    if (target.do === "go") return go(target.page);
    if (target.do === "start") return void startIn(target.path);
    if (target.do === "machine") return MACHINE_WORK[target.action]();
    if (page.kind === "folder") void listPlace(page.place, target.after);
  };
  const openActions = (row: Row | undefined): void => {
    if (row?.target.do === "go" && row.target.page.kind === "session") {
      const { sessionId } = row.target.page;
      return void act(() => machine.openSessionMenu(sessionId));
    }
    const folder = folders?.find(({ folderName }) => folderName === row?.folderName);
    if (folder) void openFolderMenu(folder);
  };
  const move = (rows: readonly Row[], step: number) => {
    const current = chosenRow(rows);
    const next = moveChoice(rows, current ? rowId(current) : null, step);
    if (next !== null) chosenIds.set(titleOf(page), next);
    draw();
  };
  const goToSection = (section: Section | undefined) => section && go({ kind: section });

  const actionFor = (key: KeyEvent): (() => void) | null => {
    if ((key.ctrl && (key.name === "c" || key.name === "d")) || key.name === "q") return () => end("quit");
    if (key.ctrl || key.meta) return null;
    const parent = parentOf(page);
    if ((key.name === "escape" || key.name === "left") && parent) return () => go(parent);
    if (key.name === "tab") {
      const step = key.shift ? SECTIONS.length - 1 : 1;
      return () => goToSection(SECTIONS[(SECTIONS.indexOf(sectionOf(page)) + step) % SECTIONS.length]);
    }
    if (/^[1-9]$/.test(key.name)) return () => void goToSection(SECTIONS[Number(key.name) - 1]);
    if (page.kind === "logs") {
      if (key.name === "pageup" || key.name === "up") return () => screen.scrollLog(-0.5);
      return key.name === "pagedown" || key.name === "down" ? () => screen.scrollLog(0.5) : null;
    }
    const rows = rowsOf(itemsOfPage());
    const row = chosenRow(rows);
    const steps: Record<string, number> = { up: -1, down: 1, pageup: -PAGE_ROWS, pagedown: PAGE_ROWS, home: -rows.length, end: rows.length };
    const step = steps[key.name];
    if (step !== undefined) return () => move(rows, step);
    if ((key.name === "return" || key.name === "kpenter") && row) return () => choose(row);
    if (key.name === "a") return () => openActions(row);
    if (key.name === "n" && page.kind === "sessions") return () => void chooseStart();
    return key.name === "n" && page.kind === "folders" ? () => void addFolder() : null;
  };
  const onKey = (key: KeyEvent) => {
    if (dialog.isOpen()) return dialog.takeKey(key);
    // The chat has its own keys.
    if (page.kind === "session") return;
    key.preventDefault();
    const quits = key.ctrl && key.name === "c";
    if (isActing && !quits) return;
    actionFor(key)?.();
  };
  renderer.keyInput.on("keypress", onKey);
  const onResize = () => {
    dialog.resize();
    draw();
  };
  renderer.on("resize", onResize);
  enableCopy(renderer);

  const onEvent = (event: RunnerEvent) => {
    if (hasEnded) return;
    if (event.type === "sessions") {
      sessions = event.sessions;
      return draw();
    }
    // An open chat shows its own.
    if (!("sessionId" in event) || (page.kind === "session" && page.sessionId === event.sessionId)) return;
    if (event.type === "notice") show(`${nameOf(event.sessionId)}: ${event.message}`);
    if (event.type === "restart-failed") show(`${nameOf(event.sessionId)}: couldn't switch accounts; kept the old one`);
    if (event.type !== "message-returned" || !event.requestId || !sentIds.has(event.requestId)) return;
    drafts.giveBack(event.sessionId, event.text);
    show(`${nameOf(event.sessionId)}: a message wasn't sent, so it's back in its message box`);
  };
  // Follows the session runner while there is one, and looks again when there
  // isn't. Only one that isn't running means there are no sessions.
  const followSessions = async () => {
    while (!hasEnded) {
      if (await connection.isRunning().catch(() => true)) {
        const following = connection.follow(onEvent);
        stopFollowing = following.stop;
        await following.ended.catch(() => {});
        sessions = null;
      } else {
        sessions = [];
      }
      draw();
      await Bun.sleep(FOLLOW_AGAIN_MS);
    }
  };
  const keepFresh = async () => {
    while (!hasEnded) {
      await refresh();
      await Bun.sleep(REFRESH_MS);
    }
  };

  draw();
  void followSessions();
  void keepFresh();

  const how = await ended;
  hasEnded = true;
  dialog.cancel();
  leavePage();
  stopFollowing();
  // Not before what was being done is over, so it can't ask in the terminal.
  void acting.finally(stopTalking);
  renderer.keyInput.off("keypress", onKey);
  renderer.off("resize", onResize);
  return how;
};
