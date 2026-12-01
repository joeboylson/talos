import { realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { ENV_KEYS, buildIdentifier, deepestFolderFor, subfolderPathWithin, type Folder } from "talos-shared";
import { askYesNo, isPersonThere } from "./ask";
import { cliError, formatTable, type Flags } from "./cli";
import type { FolderCommand } from "./commands";
import { confirmFiles, confirmFolder } from "./confirm-folder";
import { RUNNER_SCRIPT, SESSIONS_LEFT_WAIT_MS, TALOS_FOLDER } from "./constants";
import { readCredentials } from "./credentials";
import { addFolder, changeFolders, findFolder, readFolders, removeFolder, renameFolder, setFolderFiles, type FolderChange } from "./folders";
import { quoteForShell, showPath } from "./show-path";
import { connectToSessions, type SessionSummary } from "./talos-sessions";

// "~/code/x" and "./x" both become full paths, so a folder means the same
// thing however it was typed.
export const resolveFolderPath = (typedPath: string, currentFolder: string, homeFolder: string): string =>
  resolve(currentFolder, typedPath.replace(/^~(?=$|\/)/, homeFolder));

// The folder as the disk names it, or null if it isn't one. macOS folds case
// and accent forms, so "Proj" and "proj" (or two spellings of "café") are one
// folder, and only its real path tells them apart from two.
export const realFolderPath = async (path: string): Promise<string | null> => {
  const isDirectory = await stat(path).then((pathInfo) => pathInfo.isDirectory(), () => false);
  return isDirectory ? realpath(path) : null;
};

// The folder's full identifier if this machine's name can be read, or just the
// folder's own. It's said after the change is saved, so it must never fail:
// that would look like the change did.
const describeFolder = async (folderName: string): Promise<string> => {
  const serverUrl = process.env[ENV_KEYS.serverUrl];
  const credentials = serverUrl ? await readCredentials(serverUrl).catch(() => null) : null;
  if (!credentials?.machineName) return folderName;
  return buildIdentifier(["machines", credentials.machineName, "folders", folderName]);
};

const changeOrFail = (change: FolderChange): Folder => {
  if ("problem" in change) throw cliError(change.problem, "talos folders");
  return change.folder;
};

// Adds a folder (its real path) to this machine's list once it's confirmed,
// and says so. Problems come up before any question is asked.
export const addFolderAt = async (absolutePath: string, flags: Flags, note?: string): Promise<Folder> => {
  changeOrFail(addFolder(await readFolders(), absolutePath));
  await confirmFolder(absolutePath, flags.confirmPath, note);
  // It could have been swapped for a link while the questions were open.
  if ((await realFolderPath(absolutePath)) !== absolutePath) throw cliError("that folder changed; nothing was saved");
  const folder = changeOrFail(await changeFolders((folders) => addFolder(folders, absolutePath)));
  console.log(`added ${await describeFolder(folder.folderName)}`);
  return folder;
};

export const sessionsStartedIn = (folderPath: string, sessions: readonly SessionSummary[]): string[] =>
  sessions.filter(({ path }) => subfolderPathWithin(folderPath, path) !== null).map(({ sessionName }) => sessionName);

// What removing a folder leaves running. A list that can't be read is never
// taken to mean there are none.
const describeSessionsLeft = async (folderPath: string): Promise<string> => {
  const sessions = connectToSessions({ home: TALOS_FOLDER, runnerScript: RUNNER_SCRIPT });
  const running = await sessions.sessions(AbortSignal.timeout(SESSIONS_LEFT_WAIT_MS)).catch(() => null);
  if (!running) return "talos: couldn't check for sessions still running there (talos sessions)";
  const names = sessionsStartedIn(folderPath, running);
  if (names.length === 0) return "talos: no sessions that started there are running";
  return ["talos: these sessions started there and are still running; to stop them:", ...names.map((name) => `  talos sessions ${name} stop`)].join("\n");
};

// A name can be changed from the page, so removing by name shows the path and
// asks. The full path says exactly which folder, so it doesn't.
const removeFolderFor = async (nameOrPath: string): Promise<void> => {
  const shown = findFolder(await readFolders(), nameOrPath);
  if (!shown) throw cliError(`this machine has no folder ${showPath(nameOrPath)}`, "talos folders");
  if (nameOrPath !== shown.path) {
    if (!isPersonThere()) throw cliError("without a terminal, name the folder by its full path; nothing was removed", `talos folders remove ${quoteForShell(shown.path)}`);
    const isSure = await askYesNo(`Stop allowing ${shown.folderName} (${showPath(shown.path)})?`, false, { output: process.stderr });
    if (!isSure) throw cliError("nothing was removed");
  }
  const change = await changeFolders((folders) => removeFolder(folders, shown));
  changeOrFail(change);
  console.log(`removed ${await describeFolder(shown.folderName)} (${showPath(shown.path)})`);
  const covering = "folders" in change ? deepestFolderFor(change.folders, shown.path) : null;
  if (covering) console.error(`talos: sessions can still start there, because ${covering.folderName} (${showPath(covering.path)}) covers it`);
  console.error(await describeSessionsLeft(shown.path));
};

// Turning it on shows the path and asks, since a name can be changed from the
// page. Turning it off only takes access away, so it doesn't.
const setFilesFor = async (nameOrPath: string, isOn: boolean, flags: Flags): Promise<void> => {
  const shown = findFolder(await readFolders(), nameOrPath);
  if (!shown) throw cliError(`this machine has no folder ${showPath(nameOrPath)}`, "talos folders");
  if (isOn) {
    await confirmFiles(shown.path, flags.confirmPath);
    if ((await realFolderPath(shown.path)) !== shown.path) throw cliError("that folder changed; nothing was saved");
  }
  changeOrFail(await changeFolders((folders) => setFolderFiles(folders, shown, isOn)));
  console.log(`file access is ${isOn ? "on" : "off"} for ${await describeFolder(shown.folderName)} (${showPath(shown.path)})`);
};

// Folders belong to the machine these commands run on. They're kept on the
// machine itself, so nothing else can change them.
export const runFolderCommand = async (command: FolderCommand, flags: Flags): Promise<void> => {
  if (command.name === "folders-list") {
    const folders = await readFolders();
    if (flags.json) return console.log(JSON.stringify(folders, null, 2));
    if (folders.length === 0) return console.error("talos: no folders yet (talos folders add <path>)");
    const rows = folders.map(({ folderName, path, allowsFiles }) => [folderName, allowsFiles ? "on" : "off", showPath(path)]);
    return console.log(formatTable(["folder", "files", "path"], rows, process.stdout.isTTY === true));
  }

  if (command.name === "folders-add") {
    const typedPath = resolveFolderPath(command.path, process.cwd(), homedir());
    const absolutePath = await realFolderPath(typedPath);
    if (!absolutePath) throw cliError(`${showPath(typedPath)} isn't a folder`);
    return void (await addFolderAt(absolutePath, flags));
  }

  if (command.name === "folders-rename") {
    const folder = changeOrFail(await changeFolders((folders) => renameFolder(folders, command.folderName, command.newName)));
    return console.log(`renamed to ${await describeFolder(folder.folderName)}`);
  }

  if (command.name === "folders-files") return setFilesFor(command.nameOrPath, command.isOn, flags);
  return removeFolderFor(command.nameOrPath);
};
