// The session runner's start-up: talos spawns this file as its own background
// program (see RUNNER_SCRIPT), with its home as the argument. Talos's checks
// run inside it, since a check can't cross from one process to another.
import { ENV_KEYS, createLogger, readLogsMode } from "talos-shared";
import { removeLoop, runLoops } from "./loops";
import { endManagerSession } from "./managers";
import { REPLY_LENGTH } from "./reply-levels";
import { HANDOFF, OUTPUT_KINDS, PROSE_TURN } from "./session-outputs";
import { removeAllShownImages, removeShownImages } from "./shown-images";
import { checkSessionFolder } from "./subfolders";
import { connectToSessions, runSessionRunner } from "./talos-sessions";

const home = process.argv[2];
if (!home) throw new Error("session-runner.ts needs its home folder as its argument");
const log = createLogger(readLogsMode(process.env[ENV_KEYS.logsMode]));

// However it ended (stopped from the page, the talos command, at its limit
// or on its own), its loop goes now, so a new session with this name doesn't
// get it, and a manager's token stops working.
const endSession = (sessionId: string): void => {
  removeShownImages(sessionId);
  removeLoop(sessionId).catch((error: unknown) => log.warn(`loops: couldn't remove ${sessionId}'s loop: ${String(error)}`));
  endManagerSession(sessionId).catch((error: unknown) => log.warn(`managers: couldn't tell the server ${sessionId}'s manager stopped: ${String(error)}`));
};

await runSessionRunner({
  home,
  log,
  // Read fresh on every start, so a folder added or removed counts at once.
  checkFolder: checkSessionFolder,
  kinds: OUTPUT_KINDS,
  proseTurn: PROSE_TURN,
  handoff: HANDOFF,
  replyLength: REPLY_LENGTH,
  onSessionEnd: endSession,
});

// Clears images left by a runner that crashed. It has to wait until this
// runner holds the lock: before that, they could belong to a live one.
removeAllShownImages();

// Loops send through the plain calls like any other program. The session
// runner is already up by now, so runnerScript is never used to start it.
await runLoops(connectToSessions({ home, runnerScript: import.meta.path }), log);
