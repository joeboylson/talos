// Every command a workflow names (a `run:` step, `setup`, each fact) runs in an
// OS sandbox (docs/LOOP_PLAN.md, section 6): it writes only in the task's
// folder and its own temp folder, can't read the home folder's secrets, and has
// no network. macOS uses sandbox-exec; Linux uses bubblewrap, and without it
// commands don't run at all.
import { lstat, mkdtemp, readdir, realpath, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, join, relative } from "node:path";
import { TALOS_FOLDER } from "../constants";

export type CommandRun = { exitCode: number; output: string };

// Read by nothing in the sandbox, under the home folder. talos's own folder
// (TALOS_HOME, if it moved) is added to these.
// shortcut: a list, so a secret elsewhere in the home folder (another
// project's .env) is still readable; hide all of $HOME but the tool folders if that bites.
const HOME_SECRETS = [
  ".talos", ".ssh", ".aws", ".config", ".claude", ".gnupg", ".netrc", ".docker", ".npmrc", ".kube", ".git-credentials",
  ".zsh_history", ".bash_history", ".python_history", ".node_repl_history", ".psql_history", ".mysql_history", ".sqlite_history",
  "Library/Keychains", "Library/Cookies", "Library/Application Support", ".local/share/keyrings",
];
const MACHINE_SECRETS = ["/Library/Keychains"];
// What a command gets from this process's environment: nothing that could be a token.
const KEPT_ENV = ["PATH", "LANG", "USER", "TERM"];
const BUBBLEWRAP = "bwrap";
// Only the end of a command's output is kept, so a noisy one can't fill memory.
const MAX_KEPT_OUTPUT_BYTES = 64 * 1024;
// How long output is still read once the command is gone and its group killed.
const LEFTOVER_OUTPUT_WAIT_MS = 1000;

export type Hidden = { path: string; isFolder: boolean };
// `gitPaths`: those of GIT_GUARDED that are there, and on Linux every other .git below the folder.
export type SandboxPlace = { platform: NodeJS.Platform; folder: string; tempFolder: string; hidden: Hidden[]; gitPaths: Hidden[]; bubblewrap: string | null };

// A command could plant a hook or core.fsmonitor that the next git outside the
// sandbox runs: in .git/config, .git/hooks, a config .git/commondir points to,
// a submodule's or linked worktree's own git folder, or a .git of its own at
// any depth (a submodule's .git file can point anywhere); so these stay read-only.
const GIT_GUARDED = [".git", ".git/config", ".git/hooks", ".git/commondir", ".git/modules", ".git/worktrees"];
// Any path with a .git part, in any case, since macOS finds .GIT for .git.
const ANY_GIT_PATH = '(regex #"/[.][gG][iI][tT](/|$)")';

// SBPL strings read like JSON's for anything a path holds.
const quoted = (path: string): string => JSON.stringify(path);

export const macProfile = ({ folder, tempFolder, hidden }: SandboxPlace): string =>
  [
    "(version 1)",
    "(allow default)",
    "(deny network*)",
    "(deny process-info* (target others))",
    "(deny signal (target others))",
    "(deny file-write*)",
    `(allow file-write* (subpath ${quoted(folder)}) (subpath ${quoted(tempFolder)}) (literal "/dev/null") (regex #"^/dev/tty") (regex #"^/dev/fd/"))`,
    // The last rule that matches wins: no .git anywhere, then the top one's
    // objects and refs so commits work, then not its guarded parts.
    `(deny file-write* ${ANY_GIT_PATH})`,
    `(allow file-write* (subpath ${quoted(join(folder, ".git"))}) (subpath ${quoted(tempFolder)}))`,
    `(deny file-write* ${GIT_GUARDED.map((name) => `(${name === ".git" ? "literal" : "subpath"} ${quoted(join(folder, name))})`).join(" ")})`,
    ...hidden.map(({ path, isFolder }) => `(deny file-read* file-write* (${isFolder ? "subpath" : "literal"} ${quoted(path)}))`),
  ].join("\n");

// The whole root read-only, the folder and temp folder writable, each secret
// covered by an empty one (bubblewrap can only cover what's there), no network,
// and no other process in sight.
// A .git folder is bound onto itself so it can't be renamed or replaced.
// What isn't there can't be bound, so runSandboxed removes any of them the
// command made once it ends (a git run meanwhile could still see it).
const bubblewrapArgs = ({ folder, tempFolder, hidden, gitPaths }: SandboxPlace, bubblewrap: string): string[] => [
  bubblewrap,
  "--ro-bind", "/", "/",
  "--dev", "/dev",
  "--proc", "/proc",
  "--tmpfs", "/tmp",
  "--tmpfs", "/run",
  "--bind", tempFolder, tempFolder,
  "--bind", folder, folder,
  ...gitPaths.flatMap(({ path, isFolder }) => (isFolder && path === join(folder, ".git") ? ["--bind", path, path] : ["--ro-bind", path, path])),
  ...hidden.flatMap(({ path, isFolder }) => (isFolder ? ["--tmpfs", path] : ["--ro-bind", "/dev/null", path])),
  "--unshare-net",
  "--unshare-pid",
  "--unshare-ipc",
  "--die-with-parent",
  "--new-session",
  "--chdir", folder,
];

// The command line that runs `command` sandboxed, or why it can't run.
export const sandboxedArgv = (command: string, place: SandboxPlace): string[] | { problem: string } => {
  const shell = ["/bin/sh", "-c", command];
  if (place.platform === "darwin") return ["/usr/bin/sandbox-exec", "-p", macProfile(place), ...shell];
  if (place.platform === "linux" && place.bubblewrap !== null) return [...bubblewrapArgs(place, place.bubblewrap), ...shell];
  if (place.platform === "linux") return { problem: "workflow commands run only in a sandbox, and this machine has no bubblewrap; install it (apt install bubblewrap)" };
  return { problem: `workflow commands run only in a sandbox, and talos has none for ${place.platform}` };
};

// Why commands can't run on this machine, or null when they can.
export const sandboxProblem = (): string | null => {
  const tried = sandboxedArgv("true", { platform: process.platform, folder: "/", tempFolder: "/", hidden: [], gitPaths: [], bubblewrap: Bun.which(BUBBLEWRAP) });
  return "problem" in tried ? tried.problem : null;
};

const realOrSame = (path: string): Promise<string> => realpath(path).catch(() => path);

// `id`: which file it is, so one moved or swapped in is told apart.
type Found = Hidden & { id: string };

const existingOf = async (paths: string[]): Promise<Found[]> => {
  const found = await Promise.all(
    paths.map(async (path) => {
      const info = await lstat(path).catch(() => null);
      return info === null ? [] : [{ path, isFolder: info.isDirectory(), id: `${info.dev}:${info.ino}` }];
    }),
  );
  return found.flat();
};

// bubblewrap can only make read-only what's there, so on Linux every .git
// below the folder is found. macOS's profile covers them all by name.
// shortcut: the whole folder is walked before and after each command; skip
// big folders (node_modules) if that makes steps slow.
const gitEntriesOf = async (folder: string, platform: NodeJS.Platform): Promise<Found[]> => {
  const nested = platform === "linux" ? (await readdir(folder, { recursive: true })).filter((name) => basename(name) === ".git" && name !== ".git") : [];
  return existingOf([...GIT_GUARDED, ...nested].map((name) => join(folder, name)));
};

// The secrets that are there, as real paths (sandbox-exec matches real paths).
const hiddenOf = async (home: string, talosFolder: string): Promise<Hidden[]> => {
  const found = await existingOf([...new Set([...HOME_SECRETS.map((name) => join(home, name)), ...MACHINE_SECRETS, talosFolder])]);
  return Promise.all(found.map(async (hidden) => ({ ...hidden, path: await realOrSame(hidden.path) })));
};

// Kills the command's whole process group; it may be gone already. macOS
// answers EPERM, not ESRCH, for a group just killed that still holds zombies.
const killGroup = (pid: number): void => {
  try {
    process.kill(-pid, "SIGKILL");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ESRCH" && code !== "EPERM") throw error;
  }
};

// The last MAX_KEPT_OUTPUT_BYTES of a stream, read until it ends or is stopped.
const tailOf = (stream: ReadableStream<Uint8Array>): { text: Promise<string>; stop: () => void } => {
  const reader = stream.getReader();
  const readAll = async (): Promise<string> => {
    let kept = new Uint8Array(0);
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return new TextDecoder().decode(kept);
      const joined = new Uint8Array(kept.length + value.length);
      joined.set(kept);
      joined.set(value, kept.length);
      kept = joined.slice(-MAX_KEPT_OUTPUT_BYTES);
    }
  };
  return { text: readAll(), stop: () => void reader.cancel() };
};

// `env`: what the command is told about its task (TALOS_TASK, TALOS_REF_<NAME>);
// it never replaces what the sandbox sets.
export type SandboxOptions = { home?: string; talosFolder?: string; env?: Record<string, string> };

// Runs `command` in `folder` in the sandbox, with a fresh temp folder that's
// removed after. Its environment is only PATH, LANG, USER, TERM, HOME, TMPDIR and `env`.
// At the time limit, or once the command ends, all it started is killed.
// Throws when this machine has no sandbox (a command never runs without one),
// or when `folder` isn't a real path: it was checked by that path, so a link
// swapped in since must not move the command elsewhere.
// shortcut: on macOS a process that starts its own session (setsid) escapes the
// kill; Linux's own process namespace doesn't have that gap.
// shortcut: a tool that writes a cache under $HOME (bun, npm) fails in here;
// point its cache at $TMPDIR in the workflow's command until that's a problem.
export const runSandboxed = async (command: string, folder: string, timeoutMs: number, { home = homedir(), talosFolder = TALOS_FOLDER, env: taskEnv = {} }: SandboxOptions = {}): Promise<CommandRun> => {
  const realFolder = await realpath(folder);
  if (realFolder !== folder) throw new Error(`${folder} isn't a real path (it leads to ${realFolder}), so the command doesn't run`);
  const tempFolder = await realpath(await mkdtemp(join(tmpdir(), "talos-step-")));
  try {
    const gitPaths = await gitEntriesOf(folder, process.platform);
    const place: SandboxPlace = { platform: process.platform, folder, tempFolder, hidden: await hiddenOf(home, talosFolder), gitPaths, bubblewrap: Bun.which(BUBBLEWRAP) };
    const argv = sandboxedArgv(command, place);
    if ("problem" in argv) throw new Error(argv.problem);
    const env = { ...taskEnv, ...Object.fromEntries(KEPT_ENV.flatMap((key) => (process.env[key] === undefined ? [] : [[key, process.env[key]!]]))), HOME: home, TMPDIR: tempFolder };
    // Its own process group, so the kill reaches what it started.
    const child = Bun.spawn(argv, { cwd: folder, env, stdin: "ignore", stdout: "pipe", stderr: "pipe", detached: true });
    const stdout = tailOf(child.stdout);
    const stderr = tailOf(child.stderr);
    const timer = setTimeout(() => killGroup(child.pid), timeoutMs);
    const exitCode = await child.exited;
    clearTimeout(timer);
    killGroup(child.pid);
    const leftoverTimer = setTimeout(() => [stdout, stderr].forEach((tail) => tail.stop()), LEFTOVER_OUTPUT_WAIT_MS);
    const [out, err] = await Promise.all([stdout.text, stderr.text]);
    clearTimeout(leftoverTimer);
    const madeGitPaths = (await gitEntriesOf(folder, process.platform)).filter((made) => !gitPaths.some((was) => was.id === made.id));
    await Promise.all(madeGitPaths.map(({ path }) => rm(path, { recursive: true, force: true })));
    const removedNote = madeGitPaths.length === 0 ? "" : `\ntalos: removed what it made in git's own files (${madeGitPaths.map(({ path }) => relative(folder, path)).join(", ")})`;
    return { exitCode, output: `${out}${err}${removedNote}`.replaceAll(tempFolder, "$TMPDIR") };
  } finally {
    await rm(tempFolder, { recursive: true, force: true });
  }
};
