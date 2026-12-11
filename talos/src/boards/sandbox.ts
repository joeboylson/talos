// Every command a workflow names (a `run:` step, `setup`, each fact) runs in an
// OS sandbox (docs/LOOP_PLAN.md, section 6): it writes only in the task's
// folder and its own temp folder, can't read the home folder's secrets, and has
// no network. macOS uses sandbox-exec; Linux uses bubblewrap, and without it
// commands don't run at all.
import { lstat, mkdtemp, realpath, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { TALOS_FOLDER } from "../constants";

export type CommandRun = { exitCode: number; output: string };

// Read by nothing in the sandbox, under the home folder. talos's own folder
// (TALOS_HOME, if it moved) is added to these.
const HOME_SECRETS = [".talos", ".ssh", ".aws", ".config", ".claude", ".gnupg", ".netrc", "Library/Keychains", ".local/share/keyrings"];
const MACHINE_SECRETS = ["/Library/Keychains"];
// What a command gets from this process's environment: nothing that could be a token.
const KEPT_ENV = ["PATH", "LANG", "USER", "TERM"];
const BUBBLEWRAP = "bwrap";

export type Hidden = { path: string; isFolder: boolean };
export type SandboxPlace = { platform: NodeJS.Platform; folder: string; tempFolder: string; hidden: Hidden[]; bubblewrap: string | null };

// SBPL strings read like JSON's for anything a path holds.
const quoted = (path: string): string => JSON.stringify(path);

export const macProfile = ({ folder, tempFolder, hidden }: SandboxPlace): string =>
  [
    "(version 1)",
    "(allow default)",
    "(deny network*)",
    "(deny file-write*)",
    `(allow file-write* (subpath ${quoted(folder)}) (subpath ${quoted(tempFolder)}) (literal "/dev/null") (regex #"^/dev/tty") (regex #"^/dev/fd/"))`,
    ...hidden.map(({ path, isFolder }) => `(deny file-read* file-write* (${isFolder ? "subpath" : "literal"} ${quoted(path)}))`),
  ].join("\n");

// The whole root read-only, the folder and temp folder writable, each secret
// covered by an empty one (bubblewrap can only cover what's there), no network.
const bubblewrapArgs = ({ folder, tempFolder, hidden }: SandboxPlace, bubblewrap: string): string[] => [
  bubblewrap,
  "--ro-bind", "/", "/",
  "--dev", "/dev",
  "--proc", "/proc",
  "--bind", tempFolder, tempFolder,
  "--bind", folder, folder,
  ...hidden.flatMap(({ path, isFolder }) => (isFolder ? ["--tmpfs", path] : ["--ro-bind", "/dev/null", path])),
  "--unshare-net",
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
  const tried = sandboxedArgv("true", { platform: process.platform, folder: "/", tempFolder: "/", hidden: [], bubblewrap: Bun.which(BUBBLEWRAP) });
  return "problem" in tried ? tried.problem : null;
};

const realOrSame = (path: string): Promise<string> => realpath(path).catch(() => path);

// The secrets that are there, as real paths (sandbox-exec matches real paths).
const hiddenOf = async (home: string, talosFolder: string): Promise<Hidden[]> => {
  const paths = [...new Set([...HOME_SECRETS.map((name) => join(home, name)), ...MACHINE_SECRETS, talosFolder])];
  const found = await Promise.all(
    paths.map(async (path) => {
      const info = await lstat(path).catch(() => null);
      return info === null ? [] : [{ path: await realOrSame(path), isFolder: info.isDirectory() }];
    }),
  );
  return found.flat();
};

// `env`: what the command is told about its task (TALOS_TASK, TALOS_REF_<NAME>);
// it never replaces what the sandbox sets.
export type SandboxOptions = { home?: string; talosFolder?: string; env?: Record<string, string> };

// Runs `command` in `folder` in the sandbox, with a fresh temp folder that's
// removed after. Its environment is only PATH, LANG, USER, TERM, HOME, TMPDIR and `env`.
// Throws when this machine has no sandbox: a command never runs without one.
// shortcut: a tool that writes a cache under $HOME (bun, npm) fails in here;
// point its cache at $TMPDIR in the workflow's command until that's a problem.
export const runSandboxed = async (command: string, folder: string, timeoutMs: number, { home = homedir(), talosFolder = TALOS_FOLDER, env: taskEnv = {} }: SandboxOptions = {}): Promise<CommandRun> => {
  const tempFolder = await realpath(await mkdtemp(join(tmpdir(), "talos-step-")));
  try {
    const place: SandboxPlace = { platform: process.platform, folder: await realpath(folder), tempFolder, hidden: await hiddenOf(home, talosFolder), bubblewrap: Bun.which(BUBBLEWRAP) };
    const argv = sandboxedArgv(command, place);
    if ("problem" in argv) throw new Error(argv.problem);
    const env = { ...taskEnv, ...Object.fromEntries(KEPT_ENV.flatMap((key) => (process.env[key] === undefined ? [] : [[key, process.env[key]!]]))), HOME: home, TMPDIR: tempFolder };
    const child = Bun.spawn(argv, { cwd: place.folder, env, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: timeoutMs });
    const [stdout, stderr, exitCode] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    return { exitCode, output: `${stdout}${stderr}` };
  } finally {
    await rm(tempFolder, { recursive: true, force: true });
  }
};
