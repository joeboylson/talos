// The workflow's own commands a machine runs before a step, each in the
// sandbox: `setup` once per task on this machine, and every fact for a
// worker's briefing (kept by the folder's git commit, so it runs once each).
import { lstat, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { BOARD_LIMITS } from "talos-shared";
import { BOARD_STEPS_FOLDER, CREDENTIALS_FOLDER_MODE } from "../constants";
import { readIfThere, writePrivately } from "../talos-folder";
import type { CommandRun } from "./sandbox";

export type RunCommand = (command: string, folder: string, timeoutMs: number, options?: { env?: Record<string, string> }) => Promise<CommandRun>;

export const TASK_ENV = "TALOS_TASK";
export const REF_ENV_PREFIX = "TALOS_REF_";

// A command step is told which task it's for, so one workflow command can act
// on each task's own things: TALOS_TASK, and each reference as
// TALOS_REF_<NAME> (upper case, anything but letters and digits as _).
export const stepEnvOf = (taskId: string, refs: Record<string, string>): Record<string, string> => ({
  ...Object.fromEntries(Object.entries(refs).map(([name, value]) => [`${REF_ENV_PREFIX}${name.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`, value])),
  [TASK_ENV]: taskId,
});

const SETUP_TIMEOUT_MS = 10 * 60_000;
const FACT_TIMEOUT_MS = 5 * 60_000;

// Nothing posted to the board names a path on this machine: the folder becomes
// ".", and the home folder $HOME. Only the end of the output is kept.
export const outputForBoard = (output: string, folder: string, home: string, maxChars: number = BOARD_LIMITS.maxStepOutputChars): string =>
  output.replaceAll(folder, ".").replaceAll(home, "$HOME").trim().slice(-maxChars);

// A fact is its command's output, and its exit code when that wasn't 0.
export const factOf = (ran: CommandRun, folder: string, home: string): string => {
  const failed = ran.exitCode === 0 ? "" : `\n(exit code ${ran.exitCode})`;
  return `${outputForBoard(ran.output, folder, home, BOARD_LIMITS.maxFactChars - failed.length)}${failed}`;
};

const fileFor = (kind: string, ...parts: string[]): string => join(BOARD_STEPS_FOLDER, `${kind}-${new Bun.CryptoHasher("sha256").update(parts.join("\0")).digest("hex")}`);

const keep = async (path: string, text: string): Promise<void> => {
  await mkdir(BOARD_STEPS_FOLDER, { recursive: true, mode: CREDENTIALS_FOLDER_MODE });
  await writePrivately(path, text);
};

// The task's setup, unless it passed here before. Null: nothing ran.
// `env`: the task's (stepEnvOf), so one setup can prepare each task its own way.
// shortcut: setup runs in the task's folder, so a setup that makes a worktree
// per task has to put it there; give setup a place of its own if that bites.
export const runSetupOnce = async (boardId: string, taskId: string, setup: string, folder: string, runCommand: RunCommand, env: Record<string, string>): Promise<CommandRun | null> => {
  const marker = fileFor("setup", boardId, taskId, setup, folder);
  if ((await readIfThere(marker)) !== null) return null;
  const ran = await runCommand(setup, folder, SETUP_TIMEOUT_MS, { env });
  if (ran.exitCode === 0) await keep(marker, new Date().toISOString());
  return ran;
};

// The folder's commit, or null when it isn't the top of a git repo. git runs
// with no system config, hooks or fsmonitor (docs/LOOP_PLAN.md, section 6).
export const gitHead = async (folder: string): Promise<string | null> => {
  if ((await lstat(join(folder, ".git")).catch(() => null)) === null) return null;
  const args = ["git", "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "rev-parse", "HEAD"];
  const child = Bun.spawn(args, { cwd: folder, env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1" }, stdin: "ignore", stdout: "pipe", stderr: "ignore" });
  const [head, exitCode] = await Promise.all([new Response(child.stdout).text(), child.exited]);
  return exitCode === 0 ? head.trim() : null;
};

// Each fact's output, one after another. In a git repo a fact is kept by
// commit and task (`env` is the task's, from stepEnvOf), so it runs again only
// once the commit changes, and one task's fact never stands in for another's.
// shortcut: changes not yet committed don't change the commit, so a kept fact
// can be out of date while a step edits; add the diff's hash to the key if that bites.
export const gatherFacts = async (facts: Record<string, string>, folder: string, home: string, runCommand: RunCommand, env: Record<string, string>): Promise<Record<string, string>> => {
  const head = await gitHead(folder);
  const factFor = async (command: string): Promise<string> => {
    const cacheFile = head === null ? null : fileFor("fact", command, folder, head, JSON.stringify(env));
    const cached = cacheFile === null ? null : await readIfThere(cacheFile);
    if (cached !== null) return cached;
    const fact = factOf(await runCommand(command, folder, FACT_TIMEOUT_MS, { env }), folder, home);
    if (cacheFile !== null) await keep(cacheFile, fact);
    return fact;
  };
  return Object.entries(facts).reduce<Promise<Record<string, string>>>(async (soFar, [name, command]) => ({ ...(await soFar), [name]: await factFor(command) }), Promise.resolve({}));
};
