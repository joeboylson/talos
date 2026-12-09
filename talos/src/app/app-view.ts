// The app (`talos` in a terminal): the page's Sessions, Folders and Machine,
// for this machine alone. Pure: what each page shows, and where each row goes.
// app-screen.ts draws it, and app.ts ties it to the machine.
import { basename } from "node:path";
import {
  GROUP_OF_STATE,
  SESSION_STATE_GROUPS,
  contextPercent,
  deepestFolderFor,
  isContextHigh,
  isProgressOld,
  joinPlacePath,
  overallProgress,
  progressOf,
  progressPercent,
  statusOf,
  subfolderPathWithin,
  type AccountsShown,
  type Folder,
  type FolderPlace,
  type HandoffSettings,
  type LoopShown,
  type RecentFolder,
  type SessionStateGroup,
} from "talos-shared";
import { describeRules, limitText } from "../accounts";
import { CLAUDE_LIMITS } from "../talos-accounts";
import { barText, type Part } from "../attach-view";
import { describeHandoffSettings } from "../handoff-commands";
import { GROUP_MARKS, MARKS } from "../marks";
import type { StatusFacts } from "../service";
import { showPath } from "../show-path";
import type { SessionSummary } from "../talos-sessions";

export const SECTIONS = ["sessions", "folders", "machine"] as const;
export type Section = (typeof SECTIONS)[number];
export const SECTION_TITLES: Record<Section, string> = { sessions: "Sessions", folders: "Folders", machine: "Machine" };

export type Page =
  | { kind: Section }
  | { kind: "session"; sessionId: string }
  | { kind: "folder"; place: FolderPlace }
  | { kind: "logs"; isRunner: boolean };

export const sectionOf = (page: Page): Section => {
  if (page.kind === "session") return "sessions";
  if (page.kind === "folder") return "folders";
  return page.kind === "logs" ? "machine" : page.kind;
};

// Where Esc goes, or null from a main page.
export const parentOf = (page: Page): Page | null => {
  if (page.kind === "folder" && page.place.subfolderPath.length > 0) {
    return { kind: "folder", place: { ...page.place, subfolderPath: page.place.subfolderPath.slice(0, -1) } };
  }
  return page.kind === "session" || page.kind === "folder" || page.kind === "logs" ? { kind: sectionOf(page) } : null;
};

// sessions: to show a session's name; without them, its id.
export const titleOf = (page: Page, sessions: readonly SessionSummary[] = []): string => {
  const section = SECTION_TITLES[sectionOf(page)];
  if (page.kind === "session") return `${section} / ${sessions.find(({ sessionId }) => sessionId === page.sessionId)?.name ?? page.sessionId}`;
  if (page.kind === "folder") return [section, page.place.folderName, ...page.place.subfolderPath].map(showPath).join(" / ");
  return page.kind === "logs" ? `${section} / ${page.isRunner ? "Session runner log" : "Log"}` : section;
};

const MACHINE_ACTIONS = ["logs", "runner-logs", "handoff", "service-start", "service-stop", "update", "open"] as const;
export type MachineAction = (typeof MACHINE_ACTIONS)[number];

// What choosing a row does.
export type Target =
  | { do: "go"; page: Page }
  | { do: "start"; path: string }
  | { do: "list-more"; after: string }
  | { do: "machine"; action: MachineAction };

// folder: the one whose actions the row offers.
export type Row = { kind: "row"; target: Target; lines: Part[][]; folderName?: string; isRecent?: true };
export type Item = Row | { kind: "heading" | "text"; parts: Part[] };

// The same row after the list changes. A folder can also be under Recent.
export const rowId = ({ target, isRecent }: Row): string => JSON.stringify([target, isRecent === true]);

const dim = (text: string): Part => ({ text, isDim: true });
// Short states, counts and group names are capitals, as tags are on the page.
const tag = (text: string, color?: Part["color"]): Part => ({ text: text.toUpperCase(), ...(color ? { color } : { isDim: true }) });
const heading = (title: string, count?: number, mark?: { mark: string; color: Part["color"] }): Item => ({
  kind: "heading",
  parts: [...(mark ? [{ text: `${mark.mark} `, color: mark.color }] : []), tag(title), ...(count === undefined ? [] : [dim(` ${count}`)])],
});
const emptyPage = (text: string): Item => ({ kind: "text", parts: [dim(`${MARKS.none} ${text}`)] });
const LOADING: readonly Item[] = [{ kind: "text", parts: [dim(`${MARKS.doing} Loading`)] }];

// Where it started: from its folder down, or its path if no folder holds it.
export const placeText = (folders: readonly Folder[], path: string): string => {
  const folder = deepestFolderFor(folders, path);
  const subfolders = folder && subfolderPathWithin(folder.path, path);
  return folder && subfolders ? [folder.folderName, ...subfolders].map(showPath).join(" / ") : showPath(path);
};

const sessionRow = (session: SessionSummary, folders: readonly Folder[], loop: LoopShown | undefined, account: string | undefined): Row => {
  const { sessionId, name, path, context, handoffSettings, link, isSelfStarted } = session;
  const status = statusOf(session);
  const progress = progressOf(session);
  const overall = progress && overallProgress(progress.bars);
  const isOld = progress !== null && isProgressOld(progress, loop, session.state);
  const tags = [
    ...(session.state === "starting" ? [tag("starting")] : []),
    ...(isSelfStarted ? [tag("by Claude Code")] : []),
    ...(loop && !loop.hasEnded ? [tag("loop")] : []),
    ...(link === "lost" ? [tag("link lost", "red")] : []),
    ...(context ? [tag(`${contextPercent(context)}% full`, isContextHigh(context, handoffSettings) ? "yellow" : undefined)] : []),
  ];
  return {
    kind: "row",
    target: { do: "go", page: { kind: "session", sessionId } },
    lines: [
      [{ text: name, isBold: true }, ...tags.flatMap((shown) => [{ text: "  " }, shown])],
      [dim(account ? `${placeText(folders, path)}  on ${account}` : placeText(folders, path))],
      ...(status ? [[{ text: status.note ? `${status.state}: ${status.note}` : status.state }]] : []),
      ...(overall ? [[isOld ? dim(barText(overall)) : { text: barText(overall) }, dim(` ${overall.done}/${overall.total} ${progressPercent(overall)}%`)]] : []),
    ],
  };
};

// sessionAccounts: the account each session runs on, by id, once there are accounts.
type SessionsPage = { sessions: readonly SessionSummary[] | null; folders: readonly Folder[]; loops: Readonly<Record<string, LoopShown>>; sessionAccounts?: Readonly<Record<string, string>> };
export const sessionItems = ({ sessions, folders, loops, sessionAccounts = {} }: SessionsPage): readonly Item[] => {
  if (sessions === null) return LOADING;
  if (sessions.length === 0) return [emptyPage("No sessions")];
  const itemsOf = (group: SessionStateGroup): Item[] => {
    const inGroup = sessions.filter(({ state }) => GROUP_OF_STATE[state] === group).toSorted((a, b) => a.name.localeCompare(b.name) || a.sessionId.localeCompare(b.sessionId));
    return inGroup.length === 0 ? [] : [heading(group, inGroup.length, GROUP_MARKS[group]), ...inGroup.map((session) => sessionRow(session, folders, loops[session.sessionId], sessionAccounts[session.sessionId]))];
  };
  return SESSION_STATE_GROUPS.flatMap(itemsOf);
};

export const folderItems = (folders: readonly Folder[] | null, recent: readonly RecentFolder[]): readonly Item[] => {
  if (folders === null) return LOADING;
  const recentRows = recent.flatMap(({ path }): Row[] => {
    const folder = deepestFolderFor(folders, path);
    const subfolderPath = folder && subfolderPathWithin(folder.path, path);
    if (!folder || !subfolderPath) return [];
    const page: Page = { kind: "folder", place: { folderName: folder.folderName, folderPath: folder.path, subfolderPath } };
    return [{ kind: "row", isRecent: true, target: { do: "go", page }, lines: [[{ text: showPath(subfolderPath.length > 0 ? basename(path) : folder.folderName), isBold: true }], [dim(placeText(folders, path))]] }];
  });
  const folderRows = folders.map(({ folderName, path, allowsFiles }): Row => ({
    kind: "row",
    target: { do: "go", page: { kind: "folder", place: { folderName, folderPath: path, subfolderPath: [] } } },
    folderName,
    lines: [[{ text: folderName, isBold: true }, ...(allowsFiles ? [{ text: "  " }, tag("files on")] : [])], [dim(showPath(path))]],
  }));
  return [
    ...(recentRows.length > 0 ? [heading("Recent"), ...recentRows] : []),
    ...(folderRows.length > 0 ? [heading("Folders", folderRows.length), ...folderRows] : [emptyPage("No folders")]),
  ];
};

export type Listing = { names: readonly string[]; hasMore: boolean } | { problem: string };
export const placeItems = (place: FolderPlace, listing: Listing | null): readonly Item[] => {
  const path = joinPlacePath(place.folderPath, place.subfolderPath);
  const start: Item[] = [
    { kind: "text", parts: [dim(showPath(path))] },
    { kind: "row", target: { do: "start", path }, lines: [[{ text: "Start a session here", isBold: true }]] },
  ];
  if (listing === null) return [...start, ...LOADING];
  if ("problem" in listing) return [...start, { kind: "text", parts: [{ text: listing.problem, color: "red" }] }];
  if (listing.names.length === 0) return [...start, emptyPage("No subfolders")];
  const rows = listing.names.map((name): Row => ({
    kind: "row",
    target: { do: "go", page: { kind: "folder", place: { ...place, subfolderPath: [...place.subfolderPath, name] } } },
    lines: [[{ text: showPath(name) }]],
  }));
  const more: Row[] = listing.hasMore ? [{ kind: "row", target: { do: "list-more", after: listing.names.at(-1)! }, lines: [[{ text: "More" }]] }] : [];
  return [...start, heading("Subfolders"), ...rows, ...more];
};

// A machine that isn't connected is offline on the page, so it's ░ here too.
export const connectionParts = ({ connection }: Pick<StatusFacts, "connection">): Part[] => {
  if (!connection) return [dim(`${MARKS.none} `), tag("not running")];
  return connection.isConnected ? [{ text: `${MARKS.done} `, color: "green" }, tag("connected")] : [{ text: `${MARKS.doing} `, color: "yellow" }, tag("connecting")];
};

const SERVICE_TEXT: Record<StatusFacts["service"], string> = {
  "not-installed": "not set up (talos service install)",
  running: "running",
  stopped: "stopped",
  unsupported: "not on this system",
};

const actionRow = (action: MachineAction, label: string, hint: string): Row => ({
  kind: "row",
  target: { do: "machine", action },
  lines: [[{ text: label, isBold: true }], [dim(hint)]],
});

// Only shown: accounts change with `talos accounts`.
const accountItems = (accounts: AccountsShown | null, nowMs: number): Item[] => {
  if (!accounts || accounts.accounts.length === 0) return [];
  const rows = accounts.accounts.map((account): Item => ({
    kind: "text",
    parts: [
      { text: account.name, isBold: true },
      dim(`  ${CLAUDE_LIMITS.fiveHour} ${limitText(account, CLAUDE_LIMITS.fiveHour, nowMs)}  ${CLAUDE_LIMITS.weekly} ${limitText(account, CLAUDE_LIMITS.weekly, nowMs)}`),
      ...(account.isRefused ? [{ text: "  " }, tag("refused", "red")] : account.name === accounts.current ? [{ text: "  " }, tag("in use")] : []),
    ],
  }));
  return [heading("Accounts"), ...rows, { kind: "text", parts: [dim(`Switching ${describeRules(accounts.rules)}`)] }];
};

export const machineItems = (facts: StatusFacts | null, handoff: HandoffSettings | null, accounts: AccountsShown | null = null, nowMs = 0): readonly Item[] => {
  if (!facts) return LOADING;
  const rows: [string, string][] = [
    ["Version", facts.version],
    ["Server", facts.serverUrl ?? "not set"],
    ["Background", SERVICE_TEXT[facts.service]],
    ["Sessions", String(facts.sessionCount ?? 0)],
  ];
  const labelWidth = Math.max(...rows.map(([label]) => label.length)) + 2;
  const service =
    facts.service === "running"
      ? [actionRow("service-stop", "Stop in the background", "The page can't reach this machine; sessions keep running")]
      : facts.service === "stopped"
        ? [actionRow("service-start", "Start in the background", "Connects this machine to the page")]
        : [];
  return [
    { kind: "heading", parts: connectionParts(facts) },
    ...rows.map(([label, value]): Item => ({ kind: "text", parts: [dim(label.padEnd(labelWidth)), { text: value }] })),
    ...accountItems(accounts, nowMs),
    heading("Logs"),
    actionRow("logs", "Log", "Follow talos's log"),
    actionRow("runner-logs", "Session runner log", "Follow the session runner's log"),
    heading("Manage"),
    actionRow("handoff", "Handoff settings", handoff ? describeHandoffSettings(handoff) : "When sessions hand off"),
    ...service,
    actionRow("update", "Update talos", "Names any sessions it may end, and asks first"),
    actionRow("open", "Open the page", "In a browser"),
  ];
};

// What an update may end, before it's asked about. null: they couldn't be read.
// By id, since two sessions can share a name; a loop whose session isn't running shows its id.
export const updateWarning = (
  sessions: readonly { id: string; name: string }[] | null,
  loopSessionIds: readonly string[] | null,
): string => {
  const ends = "If the session runner changed, updating ends every session and loop on this machine, and Talos can't reopen them.";
  if (sessions === null || loopSessionIds === null) return `${ends}\n\nTalos couldn't check what's running, so there may be some.`;
  if (sessions.length === 0 && loopSessionIds.length === 0) return "No sessions or loops are running here.";
  const loopsAlone = loopSessionIds.filter((id) => !sessions.some((session) => session.id === id)).map((id) => ({ id, name: id }));
  const lines = [...sessions, ...loopsAlone]
    .map(({ id, name }) => `  ${name}${loopSessionIds.includes(id) ? " (has a loop)" : ""}`)
    .toSorted();
  return [ends, "", ...lines].join("\n");
};

export const hintsFor = (page: Page): string => {
  if (page.kind === "session") return "Esc stop or back  Ctrl+P commands";
  if (page.kind === "logs") return "Esc back  PgUp/PgDn scroll";
  const actions = { sessions: "n start  a actions  ", folders: "n add  a actions  ", folder: "", machine: "" }[page.kind];
  return `↑↓ move  Enter open  ${actions}${parentOf(page) ? "Esc back" : "Tab next page"}  q quit`;
};

export const moveChoice = (rows: readonly Row[], chosenId: string | null, step: number): string | null => {
  const at = rows.findIndex((row) => rowId(row) === chosenId);
  const next = rows[Math.max(0, Math.min(rows.length - 1, (at === -1 ? 0 : at) + step))];
  return next ? rowId(next) : null;
};
