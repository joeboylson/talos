import { homedir } from "node:os";
import { join } from "node:path";

// The folder talos keeps on this machine, like ~/.claude for Claude Code. It's
// also talos-sessions' home, so the session runner's files sit beside talos's.
// TALOS_HOME moves it, so a second talos (like a test against a local server)
// doesn't share this one's key or session runner.
export const TALOS_FOLDER = process.env.TALOS_HOME || join(homedir(), ".talos");
export const CREDENTIALS_FOLDER_MODE = 0o700;
export const CREDENTIALS_FILE = join(TALOS_FOLDER, "credentials.json");
// Copies of the images sessions showed, by session, until each one ends.
export const IMAGES_FOLDER = join(TALOS_FOLDER, "images");
// Which tasks' setup has run here, and facts' output kept by commit.
// shortcut: nothing cleans this folder up; clear old files once there are many tasks.
export const BOARD_STEPS_FOLDER = join(TALOS_FOLDER, "board-steps");
export const FOLDERS_FILE = join(TALOS_FOLDER, "folders.json");
export const RECENT_FOLDERS_FILE = join(TALOS_FOLDER, "recent-folders.json");
// Held during each change to the folder list or the recent folders. Not the
// old lock's name (folders.json.lock), whose leftover file holds text SQLite
// can't open. A change waits this long for another, then gives up.
export const FOLDERS_LOCK_FILE = join(TALOS_FOLDER, "folders.lock");
export const FOLDERS_LOCK_WAIT_MS = 3000;
export const FOLDERS_LOCK_TRY_EVERY_MS = 20;
// How long removing a folder waits for the session runner's list.
export const SESSIONS_LEFT_WAIT_MS = 3000;
// A pairing code waiting to be entered, so a talos started again shows it
// rather than asking the server for another.
export const WAITING_PAIRING_FILE = join(TALOS_FOLDER, "pairing.json");
// How long talos waits before reaching the server again: twice as long after
// each failure, up to the longest; a minute when the server says too many
// pairing requests came from here, since each try counts as one more.
export const RETRY_LONGEST_WAIT_MS = 30_000;
export const PAIRING_BUSY_WAIT_MS = 60_000;

// How often a running talos checks the folders and recent folders files for a
// change made by another talos command.
export const FOLDERS_CHECK_MS = 1000;

// Only this user can read the file: it holds the machine's key.
export const CREDENTIALS_FILE_MODE = 0o600;

// A copy put in place by install.sh (no git checkout), the settings it runs
// with, and the log of talos running as a service.
export const INSTALLED_APP_FOLDER = join(TALOS_FOLDER, "app");
export const INSTALLED_ENV_FILE = join(TALOS_FOLDER, "talos.env");
export const SERVICE_LOG_FILE = join(TALOS_FOLDER, "talos.log");
// How long `talos status` waits for the running talos to say whether it's connected.
export const LOCAL_STATUS_WAIT_MS = 1000;

// The session runner's start-up script, which talos spawns.
export const RUNNER_SCRIPT = new URL("./session-runner.ts", import.meta.url).pathname;
