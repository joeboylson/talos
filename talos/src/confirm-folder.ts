// Allowing a folder: the warning, then the questions that show it was
// understood. Nothing here saves anything; the caller does, once this returns.
import { realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { askChoice, askText, askYesNo, isPersonThere } from "./ask";
import { isBroadFolder, readMountPoints } from "./broad-folders";
import { cliError } from "./cli";
import { showPath, quoteForShell } from "./show-path";

const BROAD_WARNING = "This is a broad location. It may include personal files, downloaded\nprojects and other disks.";

export const folderWarning = (path: string, isBroad: boolean): string =>
  [
    `Allow sessions anywhere inside ${showPath(path)}?`,
    "",
    "From the Talos page, you'll be able to see folder names and start Claude",
    "sessions here or in any subfolder, including ones added later and other",
    "disks that show up inside it.",
    "",
    "Sessions run as you. This doesn't keep them inside this folder. Claude",
    "can use tools without asking you. Project settings can run commands as soon",
    "as a session starts, before you send a message. They can also change which",
    "tools Claude may use without asking, and where its traffic goes. Settings",
    "and instructions in folders above this one can do this too.",
    "",
    "Anyone who gets into your Talos sign-in or server could use this access and",
    "approve Claude's requests. Only allow this if you trust everything inside,",
    "now and later, and everyone who can change it or the folders above it.",
    ...(isBroad ? ["", BROAD_WARNING] : []),
    "",
  ].join("\n");

export const filesWarning = (path: string, isBroad: boolean): string =>
  [
    `Allow the Talos page to use files in ${showPath(path)}?`,
    "",
    "From the Talos page, you'll be able to choose any file here or in any",
    "subfolder as a loop's message, including ones added later and other disks",
    "that show up inside it. Folders inside it that are on your folder list keep",
    "their own setting. The file's text is sent to the session and to Claude, and",
    "shows on the page. It's read again before every run.",
    "",
    "Anyone who gets into your Talos sign-in or server could read these files,",
    "including passwords and keys. Only allow this if that's all right for",
    "everything inside, now and later.",
    ...(isBroad ? ["", BROAD_WARNING] : []),
    "",
  ].join("\n");

const NOTHING_SAVED = "nothing was saved";
type Reach = "only-here" | "anything";

const askFullPath = async (path: string): Promise<void> => {
  const typed = await askText(`Type its full path: ${showPath(path)}`, "", () => null, process.stderr);
  if (typed !== path) throw cliError(`that isn't its full path; ${NOTHING_SAVED}`);
};

// The first question's default is wrong and the second's is No, so pressing
// Enter through them allows nothing.
const askPerson = async (path: string, isBroad: boolean): Promise<void> => {
  const reach = await askChoice<Reach>(
    "What can a session started here reach?",
    [
      { value: "only-here", label: "Only this folder" },
      { value: "anything", label: "Anything I can, even outside this folder" },
    ],
    process.stderr,
  );
  if (reach === null) throw cliError(NOTHING_SAVED);
  if (reach !== "anything") throw cliError(`a session can reach anything you can, even outside this folder; ${NOTHING_SAVED}`);
  if (isBroad) await askFullPath(path);
  if (!(await askYesNo(`Allow sessions anywhere inside ${showPath(path)}?`, false, { output: process.stderr, active: "Allow", inactive: "No" }))) {
    throw cliError(NOTHING_SAVED);
  }
};

// path is the folder's real path. confirmedPath (--confirm-path) answers for a
// script, and has to match it exactly. No error names that flag: a session
// that tried this would only have to copy it.
export const confirmFolder = async (path: string, confirmedPath: string | undefined, note?: string): Promise<void> => {
  if (confirmedPath === undefined && !isPersonThere()) {
    throw cliError(`${NOTHING_SAVED}; ask a person to run this in a terminal: talos folders add ${quoteForShell(path)}`);
  }
  const isBroad = isBroadFolder(path, await realpath(homedir()).catch(homedir), await readMountPoints());
  if (note) console.error(note);
  console.error(folderWarning(path, isBroad));
  if (confirmedPath === undefined) return askPerson(path, isBroad);
  if (confirmedPath !== path) throw cliError(`the path given isn't the folder's exact real path; ${NOTHING_SAVED}`);
};

// The same for a folder's file access, with one question, whose default is No.
export const confirmFiles = async (path: string, confirmedPath: string | undefined): Promise<void> => {
  if (confirmedPath === undefined && !isPersonThere()) {
    throw cliError(`${NOTHING_SAVED}; ask a person to run this in a terminal: talos folders files ${quoteForShell(path)} on`);
  }
  const isBroad = isBroadFolder(path, await realpath(homedir()).catch(homedir), await readMountPoints());
  console.error(filesWarning(path, isBroad));
  if (confirmedPath !== undefined) {
    if (confirmedPath !== path) throw cliError(`the path given isn't the folder's exact real path; ${NOTHING_SAVED}`);
    return;
  }
  if (isBroad) await askFullPath(path);
  const isSure = await askYesNo(`Allow the page to use files in ${showPath(path)}?`, false, { output: process.stderr, active: "Allow", inactive: "No" });
  if (!isSure) throw cliError(NOTHING_SAVED);
};
