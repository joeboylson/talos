// The session runner: a background program that starts Claude Code sessions
// and holds them, so they keep running when talos restarts. talos starts
// it (see runner-client.ts) and talks to it through a file socket only this
// user can open. `talos runner stop` ends it and every session it holds.
import { uptime } from "node:os";
import { chmod, lstat, mkdir, rm } from "node:fs/promises";
import { checkCatalog } from "../kinds";
import { parseJsonOrNull } from "../json";
import { join } from "node:path";
import {
  ASK_CHECK_MS,
  CLAUDE_COMMAND,
  CLAUDE_VERSIONS_FOLDER,
  HOME_MODE,
  MOD_FOLDER,
  PINNED_CLAUDE_CODE_VERSION,
  RUNNER_SOCKET_MODE,
} from "../constants";
import { pinClaudeCode } from "../claude/pinned-claude";
import { checkLinkSilence, linkServeOptions } from "./link-server";
import { snapshotMod } from "./mod-snapshot";
import { controlServeOptions, stopRunner } from "./control-server";
import { checkHandoffs, loadHandoffSettings } from "./handoff";
import { log, paths, useRunnerInputs, type RunnerInputs } from "./inputs";
import { applyLaneEvent } from "./session-state";
import { LEADER_START_SLACK_MS, holdsLock, startedAtMsOf, takeRunnerLock } from "./runner-lock";
import { heldSessions, runnerState } from "./store";
import { SESSION_LIMITS } from "../limits";
import { replyLengthProblem } from "../reply-length";

// Process ids start over at boot, so one recorded before it means nothing now.
// shortcut: the boot time comes from the wall clock, so a clock moved forward by
// more than the time since boot makes records look older than the boot; that
// needs the jump and a second runner start together.
const BOOT_SLACK_MS = 60_000;
const bootAtMs = (): number => Date.now() - uptime() * 1000 - BOOT_SLACK_MS;

// The home holds the sockets every session reaches, so it must
// be this user's own folder, closed to everyone else, even if it was made
// before (mkdir sets the mode only when it makes the folder).
const claimHome = async (home: string): Promise<void> => {
  await mkdir(home, { recursive: true, mode: HOME_MODE });
  const info = await lstat(home);
  if (!info.isDirectory() || info.uid !== process.getuid?.()) throw new Error(`${home} isn't a folder of this user's own`);
  await chmod(home, HOME_MODE);
};

// What the sessions of a runner that died outright started is ended now. A
// group is still that session's when its leader is the process recorded (it
// started when the session did, as psutil tells processes apart), or the leader
// is gone and the group lives on: an id isn't handed out again while a group
// still has it. A process that got the number since is left alone.
const isStillTheSession = (groupId: number, atMs: number): boolean => {
  const leaderStartedAtMs = startedAtMsOf(groupId);
  return leaderStartedAtMs === null || Math.abs(leaderStartedAtMs - atMs) <= LEADER_START_SLACK_MS;
};
const endLeftSessionGroups = async (file: string): Promise<void> => {
  const saved = Bun.file(file);
  const groups = (await saved.exists()) ? parseJsonOrNull(await saved.text()) : [];
  const recent = (Array.isArray(groups) ? groups : []).filter(
    ({ groupId, atMs }) => Number.isInteger(groupId) && groupId > 1 && typeof atMs === "number" && atMs >= bootAtMs() && isStillTheSession(groupId, atMs),
  );
  recent.forEach(({ groupId }) => {
    try {
      process.kill(-groupId, "SIGKILL");
    } catch {
      // Already gone.
    }
  });
  await rm(file, { force: true });
};

// The Claude Code every session runs: the pinned copy, made from `claude` on
// the path or the installer's folder for that version. Without one, sessions
// are refused: the mod loads only in that version, and a session without it
// would never report its start.
const pinClaudeCodeOrRefuse = (pinnedFolder: string): readonly string[] => {
  const candidates = [Bun.which(CLAUDE_COMMAND), join(CLAUDE_VERSIONS_FOLDER, PINNED_CLAUDE_CODE_VERSION)];
  const pinned = pinClaudeCode(pinnedFolder, PINNED_CLAUDE_CODE_VERSION, candidates);
  if (pinned) {
    runnerState.expectedClaudeVersion = PINNED_CLAUDE_CODE_VERSION;
    return [pinned];
  }
  runnerState.cannotStartWhy = `talos needs Claude Code ${PINNED_CLAUDE_CODE_VERSION}, and this machine doesn't have it`;
  log.warn(`runner: ${runnerState.cannotStartWhy}`);
  return [CLAUDE_COMMAND];
};

export const runSessionRunner = async (inputs: RunnerInputs): Promise<void> => {
  checkCatalog({ kinds: inputs.kinds, proseTurn: inputs.proseTurn });
  if (inputs.handoff && !inputs.kinds.some(({ kind, requestText }) => kind === inputs.handoff?.kind && requestText)) {
    throw new Error(`handoff's kind, ${inputs.handoff.kind}, isn't one that's asked for`);
  }
  const lengthProblem = inputs.replyLength && replyLengthProblem(inputs.replyLength);
  if (lengthProblem) throw new Error(lengthProblem);
  useRunnerInputs(inputs);
  const { home, runnerSocket, linkSocket, runnerLock, modSnapshots, pinnedClaudeCode } = paths();
  await claimHome(home);
  if (!takeRunnerLock(runnerLock)) {
    log.event("runner: another session runner holds this home; leaving it be");
    process.exit(0);
  }
  loadHandoffSettings();
  await endLeftSessionGroups(paths().sessionGroups);
  // Tests pass their own Claude Code (a stand-in), which isn't pinned.
  if (!inputs.claudeCommand) useRunnerInputs({ ...inputs, claudeCommand: pinClaudeCodeOrRefuse(pinnedClaudeCode) });
  runnerState.modSnapshotFolder = snapshotMod(MOD_FOLDER, modSnapshots, PINNED_CLAUDE_CODE_VERSION).folder;
  // A stop from the system (logout, kill) ends the sessions, the same as stopRunner.
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.on(signal, () => void stopRunner());
  await Promise.all([rm(runnerSocket, { force: true }), rm(linkSocket, { force: true })]);
  Bun.serve(controlServeOptions(runnerSocket) as unknown as Parameters<typeof Bun.serve>[0]);
  Bun.serve(linkServeOptions(linkSocket) as unknown as Parameters<typeof Bun.serve>[0]);
  await chmod(runnerSocket, RUNNER_SOCKET_MODE);
  await chmod(linkSocket, RUNNER_SOCKET_MODE);
  setInterval(checkLinkSilence, SESSION_LIMITS.linkCheckMs);
  setInterval(() => {
    if (!holdsLock(runnerLock)) return void stopRunner();
    [...heldSessions.keys()].forEach((sessionName) => applyLaneEvent(sessionName, { type: "tick" }));
    checkHandoffs();
  }, ASK_CHECK_MS);
  log.event(`runner: listening on ${runnerSocket}`);
};
