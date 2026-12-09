// Opens the app on this machine's own talos. Loaded only when it's opened, so
// if the terminal UI can't load, every command still runs.
import { existsSync } from "node:fs";
import { createCliRenderer } from "@opentui/core";
import { accountsLastSeen } from "../accounts";
import { openPalette } from "../attach-palette";
import { parseArgs } from "../cli";
import { RUNNER_SCRIPT, SERVICE_LOG_FILE, TALOS_FOLDER } from "../constants";
import { runFolderCommand } from "../folder-commands";
import { readFolders } from "../folders";
import { openHandoffMenu } from "../handoff-commands";
import { loopSessionIds, readShownLoops } from "../loops";
import { RUNNER_LOG_FILE, openMachinePage } from "../machine-commands";
import { readRecentFolders } from "../recent-folders";
import { isInstalledCopy, readStatus, startService, stopService, updateTalos } from "../service";
import { startSession } from "../session-commands";
import { showPath } from "../show-path";
import { REFUSALS, listSubfolders } from "../subfolders";
import { connectToSessions } from "../talos-sessions";
import { runApp, type AppMachine } from "./app";

const LOG_LINES_SHOWN = 200;
const TAB = "  ";
const NO_FLAGS = parseArgs([]).flags;

// A log can hold what a session wrote, so nothing in it reaches the terminal as
// anything but text.
export const cleanLogLine = (line: string): string => showPath(Bun.stripANSI(line).replaceAll("\t", TAB));

const readLines = async (stdout: ReadableStream<Uint8Array>, onLines: (lines: string[]) => void): Promise<void> => {
  const decoder = new TextDecoder();
  let unread = "";
  for await (const chunk of stdout) {
    const lines = (unread + decoder.decode(chunk, { stream: true })).split("\n");
    unread = lines.pop() ?? "";
    if (lines.length > 0) onLines(lines.map(cleanLogLine));
  }
};

// -F: the log is moved aside and started again when it gets long.
export const followLog = (logFile: string, onLines: (lines: string[]) => void): (() => void) => {
  if (!existsSync(logFile)) {
    onLines(["No log yet"]);
    return () => {};
  }
  const following = Bun.spawn(["tail", "-n", String(LOG_LINES_SHOWN), "-F", logFile], { stdout: "pipe", stderr: "ignore" });
  // Stopping it ends the stream partway, which isn't a problem.
  void readLines(following.stdout, onLines).catch(() => {});
  return () => following.kill();
};

const thisMachine = (): AppMachine => {
  const sessions = connectToSessions({ home: TALOS_FOLDER, runnerScript: RUNNER_SCRIPT });
  return {
    sessions,
    readFolders,
    readRecentFolders,
    readLoops: () => readShownLoops(Date.now()),
    readAccounts: accountsLastSeen,
    loopSessionIds,
    readStatus,
    listPlace: async (place, after) => {
      const listed = await listSubfolders(place, after === undefined ? {} : { after });
      return "problem" in listed ? { problem: REFUSALS[listed.problem].reason } : listed;
    },
    followLog: (isRunner, onLines) => followLog(isRunner ? RUNNER_LOG_FILE : SERVICE_LOG_FILE, onLines),
    startSession: (path, name) => startSession(path, { ...NO_FLAGS, ...(name && { name }) }),
    changeFolder: (command) => runFolderCommand(command, NO_FLAGS),
    openSessionMenu: (sessionId) => openPalette(sessions, sessionId),
    openHandoffMenu: async () => {
      await sessions.ensureRunning();
      return openHandoffMenu(sessions);
    },
    startService,
    stopService,
    openPage: openMachinePage,
    updateProblem: () => (isInstalledCopy() ? null : "This copy runs from a git checkout. Update it with: git pull"),
  };
};

export const openApp = async (): Promise<void> => {
  const renderer = await createCliRenderer({ exitOnCtrlC: false, openConsoleOnError: false });
  const how = await runApp(renderer, thisMachine(), { isColored: !process.env.NO_COLOR }).finally(async () => {
    renderer.destroy();
    await renderer.closed;
  });
  if (how === "update") updateTalos();
  process.exit(0);
};
