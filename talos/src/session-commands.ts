import { homedir } from "node:os";
import { basename } from "node:path";
import { ENV_KEYS, buildIdentifier, contextPercent, deepestFolderFor, requireEnv, toSessionName, type Folder } from "talos-shared";
import { accountToStartOn, recordSessionAccount } from "./accounts";
import { cliError, formatTable, type Flags } from "./cli";
import { isLoopCommand, type SessionCommand } from "./commands";
import { runLoopCommand } from "./loops";
import { RUNNER_SCRIPT, TALOS_FOLDER } from "./constants";
import { readCredentials } from "./credentials";
import { readFolders } from "./folders";
import { askChoice, say, tell } from "./ask";
import { addFolderAt, realFolderPath, resolveFolderPath } from "./folder-commands";
import { runHandoffSettings } from "./handoff-commands";
import { openPage, pageAddress } from "./machine-commands";
import { saveRecentFolder } from "./recent-folders";
import { quoteForShell, showPath } from "./show-path";
import { connectToSessions, type Result, type SessionSummary } from "./talos-sessions";

const sessions = connectToSessions({ home: TALOS_FOLDER, runnerScript: RUNNER_SCRIPT });

const succeedOrFail = (result: Result, fix?: string): void => {
  if (!result.ok) throw cliError(result.reason, fix);
};

const runningSessions = async (): Promise<SessionSummary[]> => ((await sessions.isRunning()) ? sessions.sessions() : []);

// This machine's name on the server, which a session's identifier and page
// address carry.
export const machineNameOrFail = async (): Promise<string> => {
  const machineName = (await readCredentials(requireEnv(ENV_KEYS.serverUrl)))?.machineName;
  if (!machineName) throw cliError("this machine isn't paired yet", "talos service install");
  return machineName;
};

const listSessions = async (flags: Flags): Promise<void> => {
  const list = await runningSessions();
  if (flags.json) return say(JSON.stringify(list, null, 2));
  if (list.length === 0) return tell("talos: no sessions (talos sessions start <folder>)");
  // Escaped when piped too: a path is the last column, and a tab or line break in one would split its row.
  const rows = list.map(({ sessionId, name, folderName, state, context, path }) => [
    name,
    sessionId,
    folderName,
    state === "idle" ? "ready" : state,
    context ? `${contextPercent(context)}%` : "-",
    showPath(path),
  ]);
  say(formatTable(["session", "id", "folder", "state", "context", "path"], rows, process.stdout.isTTY === true));
};

// Where a start goes: a folder by its name, or the deepest of this machine's
// folders that holds what was typed (realPath: it as a real folder on disk, if
// it is one). A folder on disk outside all of them comes back to be allowed.
type StartPlace = { folder: Folder; path: string };
export const chooseStartPlace = (typed: string, folders: readonly Folder[], realPath: string | null): StartPlace | { pathToAdd: string } => {
  const named = folders.find(({ folderName }) => folderName === typed);
  if (named) return { folder: named, path: named.path };
  if (!realPath) throw cliError(`this machine has no folder called ${showPath(typed)}`, "talos folders");
  const covering = deepestFolderFor(folders, realPath);
  return covering ? { folder: covering, path: realPath } : { pathToAdd: realPath };
};

// A new session's name: the folder it starts in, unless --name says otherwise.
export const sessionNameFor = ({ folder, path }: StartPlace, wantedName: string | undefined): string =>
  toSessionName(wantedName ?? "") || (path === folder.path ? folder.folderName : toSessionName(basename(path)) || folder.folderName);

// The session typed: its id, or its name if only one running session has it.
// Anything else is left as typed, for the runner to say there's no such session.
export const findSessionId = (typed: string, running: readonly SessionSummary[]): string => {
  if (running.some(({ sessionId }) => sessionId === typed)) return typed;
  const named = running.filter(({ name }) => name === typed);
  if (named.length > 1) throw cliError(`more than one session is called ${typed}; use its id`, "talos sessions");
  return named[0]?.sessionId ?? typed;
};

const ALLOWS_LATER_STARTS = "talos: allowing this folder also lets the Talos page start sessions in it later, even if this start fails\n";
const allowForStart = async (path: string, flags: Flags): Promise<StartPlace> => {
  const folder = await addFolderAt(path, flags, ALLOWS_LATER_STARTS);
  tell(`talos: to stop allowing it: talos folders remove ${quoteForShell(path)}`);
  return { folder, path };
};

// Returns the new session's id.
export const startSession = async (typed: string, flags: Flags): Promise<string> => {
  const folders = await readFolders();
  const machineName = await machineNameOrFail();
  const realPath = await realFolderPath(resolveFolderPath(typed, process.cwd(), homedir()));
  const chosen = chooseStartPlace(typed, folders, realPath);
  const place = "folder" in chosen ? chosen : await allowForStart(chosen.pathToAdd, flags);
  await sessions.ensureRunning();
  const sessionId = crypto.randomUUID();
  // Recorded first, so the running talos never takes it for one on no account.
  const account = await accountToStartOn();
  await recordSessionAccount(sessionId, account);
  succeedOrFail(await sessions.start(sessionId, place.folder.folderName, place.path, { name: sessionNameFor(place, flags.name), ...(account && { env: account.env }) }));
  say(`started ${buildIdentifier(["machines", machineName, "sessions", sessionId])}`);
  say(pageAddress(["sessions", machineName, sessionId]));
  await saveRecentFolder(place.path, tell);
  return sessionId;
};

// The text typed after `send`, or, with none, what's piped in.
const readMessage = async (text: string | null): Promise<string> => {
  if (text !== null) return text;
  if (process.stdin.isTTY) throw cliError("there's no message to send", 'talos sessions <session> send "<text>"', 2);
  return (await Bun.stdin.text()).trim();
};

const sendMessage = async (sessionId: string, sessionName: string, text: string | null): Promise<void> => {
  const message = await readMessage(text);
  if (!message) throw cliError("the message is empty");
  if (!(await sessions.isRunning())) throw cliError(`there's no session ${sessionId}`, "talos sessions");
  succeedOrFail(await sessions.send(sessionId, message), "talos sessions");
  say(`sent to ${sessionName}`);
};

// Which session to attach to, when none was named: the only one running, or
// one chosen from a numbered list in the terminal.
const chooseSession = async (): Promise<string> => {
  const running = await runningSessions();
  if (running.length === 0) throw cliError("no sessions are running", "talos sessions start <folder>");
  if (running.length === 1) return running[0]!.sessionId;
  if (!process.stdin.isTTY) throw cliError("there's more than one session; name one", "talos sessions <session> attach", 2);
  const choices = running.map(({ sessionId, name, path, state }) => ({ value: sessionId, label: name, hint: `${showPath(path)}, ${state === "idle" ? "ready" : state}` }));
  const chosen = await askChoice("Attach to which session?", choices);
  if (!chosen) throw cliError("nothing attached");
  return chosen;
};

// The session's conversation in your terminal, and a line to type into,
// until Ctrl-D (or Ctrl-C with no turn running) leaves it running.
const attach = async (named: string | null): Promise<void> => {
  const sessionId = named ?? (await chooseSession());
  const isRunning = (await runningSessions()).some((session) => session.sessionId === sessionId);
  if (!isRunning) throw cliError(`there's no session ${sessionId}`, "talos sessions");
  // Only attach loads the terminal UI and its native code, so if it can't load,
  // everything else (the service too) still runs.
  const { attachToSession } = await import("./attach");
  await attachToSession(sessions, sessionId);
};

export const stopSession = async (sessionId: string, sessionName: string): Promise<void> => {
  succeedOrFail(await sessions.stop(sessionId), "talos sessions");
  say(`stopped ${sessionName}`);
};

export const openSession = async (sessionId: string): Promise<void> => {
  const isRunning = (await runningSessions()).some((session) => session.sessionId === sessionId);
  if (!isRunning) throw cliError(`there's no session ${sessionId}`, "talos sessions");
  openPage(pageAddress(["sessions", await machineNameOrFail(), sessionId]));
};

export const runSessionCommand = async (typedCommand: SessionCommand, flags: Flags): Promise<void> => {
  const running = "sessionId" in typedCommand && typedCommand.sessionId ? await runningSessions() : [];
  const command = "sessionId" in typedCommand && typedCommand.sessionId ? { ...typedCommand, sessionId: findSessionId(typedCommand.sessionId, running) } : typedCommand;
  // Shown by its name where it's running; a session that isn't keeps its id.
  const runningNameOf = (sessionId: string) => running.find((session) => session.sessionId === sessionId)?.name ?? null;
  const nameOf = (sessionId: string) => runningNameOf(sessionId) ?? sessionId;
  if (isLoopCommand(command)) return runLoopCommand(command, flags, runningNameOf(command.sessionId));
  if (command.name === "sessions-list") return listSessions(flags);
  if (command.name === "sessions-handoff-settings") return runHandoffSettings(sessions, flags);
  if (command.name === "sessions-start") return void (await startSession(command.folder, flags));
  if (command.name === "sessions-send") return sendMessage(command.sessionId, nameOf(command.sessionId), command.text);
  if (command.name === "sessions-attach") return attach(command.sessionId);
  if (command.name === "sessions-open") return openSession(command.sessionId);
  if (!(await sessions.isRunning())) {
    if (command.name === "runner-stop") return tell("talos: the session runner isn't running");
    throw cliError(`there's no session ${command.sessionId}`, "talos sessions");
  }
  if (command.name === "sessions-handoff") {
    succeedOrFail(await sessions.handOff(command.sessionId), "talos sessions");
    return say(`${nameOf(command.sessionId)} will hand off`);
  }
  if (command.name === "sessions-stop") {
    return stopSession(command.sessionId, nameOf(command.sessionId));
  }
  if (command.name === "sessions-rename") {
    const name = toSessionName(command.newName);
    if (!name) throw cliError("the name is empty");
    succeedOrFail(await sessions.rename(command.sessionId, name), "talos sessions");
    return say(`renamed ${nameOf(command.sessionId)} to ${name}`);
  }
  await sessions.stopRunner();
  say("stopped the session runner and its sessions");
};
