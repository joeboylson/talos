// Running talos in the background, at every login and again if it stops: a
// launch agent on macOS, a systemd user service on Linux (`talos service ...`).
// `talos update` brings an installed copy up to main (see install.sh), and
// `talos status` says where this machine stands.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { dirname, join } from "node:path";
import {
  createLogger,
  ENV_KEYS,
  httpOriginFromServerUrl,
  LOCAL_STATUS_HOST,
  LOCAL_STATUS_PORT,
  LOCAL_STATUS_ROUTE,
  parseJsonOrNull,
  readLogsMode,
  requireEnv,
  toIdentifierName,
  type LocalStatus,
} from "talos-shared";
import { INSTALLED_APP_FOLDER, INSTALLED_ENV_FILE, LOCAL_STATUS_WAIT_MS, RUNNER_SCRIPT, SERVICE_LOG_FILE, TALOS_FOLDER } from "./constants";
import { readCredentials } from "./credentials";
import { say } from "./ask";
import { cliError, type Flags } from "./cli";
import { acceptMachine } from "./pairing";
import { connectToSessions } from "./talos-sessions";

// install.sh and uninstall.sh use these same names.
export const LAUNCH_AGENT_LABEL = "local.talos";
export const SYSTEMD_UNIT_NAME = "talos.service";
const LAUNCH_AGENT_FILE = join(homedir(), "Library", "LaunchAgents", `${LAUNCH_AGENT_LABEL}.plist`);
const SYSTEMD_UNIT_FILE = join(homedir(), ".config", "systemd", "user", SYSTEMD_UNIT_NAME);
export const INSTALL_SCRIPT_URL = "https://raw.githubusercontent.com/joeboylson/talos/main/install.sh";
// Seconds the system waits before starting talos again after it stops.
const RESTART_WAIT_SECONDS = 10;
// How many times install checks that an unloaded launch agent is gone: 10 seconds in all.
export const UNLOAD_CHECKS = 50;
const UNLOAD_CHECK_EVERY_MS = 200;

const INDEX_SCRIPT = new URL("./index.ts", import.meta.url).pathname;
// A copy install.sh put in place, rather than a git checkout.
export const isInstalledCopy = (): boolean => INDEX_SCRIPT.startsWith(`${INSTALLED_APP_FOLDER}/`);
// The settings talos runs with: an installed copy's, or a checkout's .env.
const envFileOf = (): string => (isInstalledCopy() ? INSTALLED_ENV_FILE : join(dirname(INDEX_SCRIPT), "..", "..", ".env"));

// This talos, as a command line another program can run (a manager's hook).
export const talosCommandLine = (): string[] => [process.execPath, `--env-file=${envFileOf()}`, INDEX_SCRIPT];

// What the service runs, with what environment, and where its output goes.
export type ServiceSpec = { programArguments: string[]; environment: Record<string, string>; logFile: string };

const escapeXml = (text: string): string =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const xmlString = (text: string): string => `<string>${escapeXml(text)}</string>`;

// KeepAlive starts it again after a crash, but not after a clean exit: talos
// exits 0 only when another talos on this machine took over (a `talos connect`
// in a terminal), which a restart would take back. `talos service install`
// (and so `talos update`) restarts it itself.
export const buildLaunchAgentPlist = ({ programArguments, environment, logFile }: ServiceSpec): string =>
  [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    "<dict>",
    `  <key>Label</key>${xmlString(LAUNCH_AGENT_LABEL)}`,
    `  <key>ProgramArguments</key><array>${programArguments.map(xmlString).join("")}</array>`,
    `  <key>EnvironmentVariables</key><dict>${Object.entries(environment)
      .map(([name, value]) => `<key>${escapeXml(name)}</key>${xmlString(value)}`)
      .join("")}</dict>`,
    "  <key>RunAtLoad</key><true/>",
    "  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>",
    `  <key>ThrottleInterval</key><integer>${RESTART_WAIT_SECONDS}</integer>`,
    `  <key>StandardOutPath</key>${xmlString(logFile)}`,
    `  <key>StandardErrorPath</key>${xmlString(logFile)}`,
    "</dict>",
    "</plist>",
    "",
  ].join("\n");

// systemd reads a quoted word whole, spaces and all; a backslash or quote
// inside is escaped, and % (its own specifier sign) doubled.
const systemdQuoted = (text: string): string => `"${text.replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("%", "%%")}"`;

// Restart=on-failure starts it again after a crash, not a clean exit, as KeepAlive does.
export const buildSystemdUnit = ({ programArguments, environment, logFile }: ServiceSpec): string =>
  [
    "[Unit]",
    "Description=talos",
    "",
    "[Service]",
    `ExecStart=${programArguments.map(systemdQuoted).join(" ")}`,
    ...Object.entries(environment).map(([name, value]) => `Environment=${systemdQuoted(`${name}=${value}`)}`),
    "Restart=on-failure",
    `RestartSec=${RESTART_WAIT_SECONDS}`,
    `StandardOutput=append:${logFile}`,
    `StandardError=append:${logFile}`,
    "",
    "[Install]",
    "WantedBy=default.target",
    "",
  ].join("\n");

// The launcher a person put first in the old file, so talos starts through it
// (on macOS, one with access to an external disk). It's kept when the file is
// written again. It comes before the program talos runs, which is bun.
export const launcherIn = (oldArguments: readonly string[]): string[] => {
  const programIndex = oldArguments.findIndex((argument) => argument.startsWith("--env-file="));
  return programIndex > 1 ? oldArguments.slice(0, programIndex - 1) : [];
};

// What the service runs, behind the old file's launcher if it had one.
export const serviceArguments = (oldArguments: readonly string[]): string[] => [
  ...launcherIn(oldArguments),
  process.execPath,
  `--env-file=${envFileOf()}`,
  INDEX_SCRIPT,
  "connect",
];

// The arguments in a launch agent's file. One that's there but can't be read
// stops the install, since writing over it could lose its launcher.
export const readProgramArguments = (plistFile: string): string[] => {
  if (!existsSync(plistFile)) return [];
  const read = Bun.spawnSync(["plutil", "-extract", "ProgramArguments", "json", "-o", "-", plistFile], { stdout: "pipe", stderr: "ignore" });
  const programArguments = read.exitCode === 0 ? parseJsonOrNull(read.stdout.toString()) : null;
  const isRead = Array.isArray(programArguments) && programArguments.every((argument) => typeof argument === "string");
  if (!isRead) throw cliError(`${plistFile} can't be read, and may start talos through a launcher; fix it first`);
  return programArguments;
};

const succeeds = (command: string[]): boolean => Bun.spawnSync(command, { stdout: "ignore", stderr: "ignore" }).exitCode === 0;
const outputOf = (command: string[]): string => Bun.spawnSync(command, { stdout: "pipe", stderr: "ignore" }).stdout.toString();

// Each system's file, and how to load it (start it now and at every login,
// replacing one loaded before, so a new file counts), unload it, start and
// stop it now, and ask whether it runs.
type Service = {
  file: string;
  build: (spec: ServiceSpec) => string;
  oldArguments: () => string[];
  load: () => Promise<LoadProblem | null>;
  unload: () => void;
  start: () => boolean;
  stop: () => boolean;
  isRunning: () => boolean;
};
const launchdJob = (): string => `gui/${process.getuid?.()}/${LAUNCH_AGENT_LABEL}`;
const launchdDomain = (): string => `gui/${process.getuid?.()}`;
// bootout can answer before the job and its process are gone, and loading the
// new file then fails, or leaves the old talos running. So both have to be gone
// first. Nothing is loaded, and nothing kickstarted, if they won't go.
type LaunchAgentSteps = {
  unload: () => void;
  isLoaded: () => boolean;
  // The job's process and any talos connect of its, or left over from an earlier
  // try. Read before it's unloaded (launchd forgets the job's after).
  processIds: () => number[];
  isAlive: (processId: number) => boolean;
  load: () => boolean;
  wait: () => Promise<void>;
};
// Why the new talos isn't running, and what to run to find out more.
type LoadProblem = { problem: string; fix: string };
const wontStart = (file: string): LoadProblem => ({ problem: `the system wouldn't start ${file}`, fix: "talos logs" });

export const reloadLaunchAgent = async ({ unload, isLoaded, processIds, isAlive, load, wait }: LaunchAgentSteps): Promise<LoadProblem | null> => {
  const oldProcessIds = processIds();
  unload();
  const isGone = () => !isLoaded() && !oldProcessIds.some(isAlive);
  const waitUntilGone = async (checksLeft: number): Promise<boolean> => {
    if (isGone()) return true;
    if (checksLeft === 0) return false;
    await wait();
    return waitUntilGone(checksLeft - 1);
  };
  if (await waitUntilGone(UNLOAD_CHECKS)) return load() ? null : wontStart(LAUNCH_AGENT_FILE);
  const leftIds = oldProcessIds.filter(isAlive);
  if (leftIds.length === 0) return { problem: "the old talos is still loaded, so the new one wasn't started", fix: `launchctl print ${launchdJob()}` };
  return { problem: `the old talos is still running (process ${leftIds.join(", ")}), so the new one wasn't started`, fix: `ps -p ${leftIds.join(",")}` };
};

const isProcessAlive = (processId: number): boolean => {
  try {
    process.kill(processId, 0);
    return true;
  } catch {
    return false;
  }
};
export const processIdIn = (launchctlPrint: string): number | null => Number(launchctlPrint.match(/^\s*pid = (\d+)$/m)?.[1]) || null;
// Behind a launcher, the job's process is the launcher and talos connect is its
// child. Without one it's talos connect itself, whose own child, the session
// runner, outlives it and is never waited for. One whose launcher is gone (an
// earlier try gave up on it) belongs to process 1. Only this install's counts
// there, by its whole path.
const FIRST_PROCESS_ID = 1;
export const oldConnectIds = (jobId: number | null, processList: string, script: string): number[] =>
  processList.split("\n").flatMap((line) => {
    const [, processId, parentId, command = ""] = line.match(/^\s*(\d+)\s+(\d+)\s+(.*)$/) ?? [];
    const isUnderJob = jobId !== null && Number(parentId) === jobId && command.endsWith("/index.ts connect");
    const isLeftOver = Number(parentId) === FIRST_PROCESS_ID && command.endsWith(`${script} connect`);
    return isUnderJob || isLeftOver ? [Number(processId)] : [];
  });
const unloadLaunchAgent = (): boolean => succeeds(["launchctl", "bootout", launchdJob()]);
const launchAgentSteps: LaunchAgentSteps = {
  unload: unloadLaunchAgent,
  isLoaded: () => succeeds(["launchctl", "print", launchdJob()]),
  processIds: () => {
    const jobId = processIdIn(outputOf(["launchctl", "print", launchdJob()]));
    const connectIds = oldConnectIds(jobId, outputOf(["ps", "-Axww", "-o", "pid=,ppid=,command="]), INDEX_SCRIPT);
    return jobId === null ? connectIds : [jobId, ...connectIds];
  },
  isAlive: isProcessAlive,
  load: () => succeeds(["launchctl", "bootstrap", launchdDomain(), LAUNCH_AGENT_FILE]),
  wait: () => Bun.sleep(UNLOAD_CHECK_EVERY_MS),
};

// A stopped launch agent is unloaded, so the next login (or a start) loads it again.
const SERVICES: Partial<Record<NodeJS.Platform, Service>> = {
  darwin: {
    file: LAUNCH_AGENT_FILE,
    build: buildLaunchAgentPlist,
    oldArguments: () => readProgramArguments(LAUNCH_AGENT_FILE),
    load: () => reloadLaunchAgent(launchAgentSteps),
    unload: unloadLaunchAgent,
    start: () => succeeds(["launchctl", "bootstrap", launchdDomain(), LAUNCH_AGENT_FILE]) || succeeds(["launchctl", "kickstart", launchdJob()]),
    stop: unloadLaunchAgent,
    isRunning: () => outputOf(["launchctl", "print", launchdJob()]).includes("state = running"),
  },
  linux: {
    file: SYSTEMD_UNIT_FILE,
    build: buildSystemdUnit,
    oldArguments: () => [],
    load: async () =>
      succeeds(["systemctl", "--user", "daemon-reload"]) &&
      succeeds(["systemctl", "--user", "enable", SYSTEMD_UNIT_NAME]) &&
      succeeds(["systemctl", "--user", "restart", SYSTEMD_UNIT_NAME])
        ? null
        : wontStart(SYSTEMD_UNIT_FILE),
    unload: () => {
      succeeds(["systemctl", "--user", "disable", "--now", SYSTEMD_UNIT_NAME]);
      succeeds(["systemctl", "--user", "daemon-reload"]);
    },
    start: () => succeeds(["systemctl", "--user", "start", SYSTEMD_UNIT_NAME]),
    stop: () => succeeds(["systemctl", "--user", "stop", SYSTEMD_UNIT_NAME]),
    isRunning: () => succeeds(["systemctl", "--user", "is-active", "--quiet", SYSTEMD_UNIT_NAME]),
  },
};

const serviceForThisSystem = (): Service => {
  const service = SERVICES[process.platform];
  if (!service) throw cliError(`running in the background works on macOS and Linux, not ${process.platform}`, "talos connect");
  return service;
};
const installedService = (): Service => {
  const service = serviceForThisSystem();
  if (!existsSync(service.file)) throw cliError("it isn't set up to run in the background", "talos service install");
  return service;
};

// Pairs first, here, if it isn't yet: the code to enter on the page would be
// lost in the service's log. Sessions get the PATH talos is installed from, so
// their tools (git, brew's) are where they are in a terminal; a service's own
// PATH has almost nothing.
export const installService = async (): Promise<void> => {
  const service = serviceForThisSystem();
  const serverUrl = requireEnv(ENV_KEYS.serverUrl);
  const log = createLogger(readLogsMode(process.env[ENV_KEYS.logsMode]));
  const wantedMachineName = toIdentifierName(process.env[ENV_KEYS.machineName] || hostname());
  const { machineName } = await acceptMachine(serverUrl, httpOriginFromServerUrl(serverUrl), wantedMachineName, log);
  const spec = {
    programArguments: serviceArguments(service.oldArguments()),
    environment: { PATH: process.env.PATH ?? "/usr/bin:/bin", ...(process.env.TALOS_HOME && { TALOS_HOME: process.env.TALOS_HOME }) },
    logFile: SERVICE_LOG_FILE,
  };
  mkdirSync(dirname(service.file), { recursive: true });
  writeFileSync(service.file, service.build(spec));
  const loadProblem = await service.load();
  if (loadProblem) throw cliError(loadProblem.problem, loadProblem.fix);
  say(`${machineName} runs in the background now, and at every login (talos status, talos logs)`);
};

// The session runner and its sessions go on until `talos runner stop`.
export const uninstallService = (): void => {
  const service = serviceForThisSystem();
  service.unload();
  rmSync(service.file, { force: true });
  say("no longer runs in the background");
};

export const startService = (): void => {
  const service = installedService();
  if (service.isRunning()) return say("already running in the background");
  if (!service.start()) throw cliError("the system wouldn't start it", "talos logs");
  say("running in the background");
};

// Its sessions keep running in the session runner, and come back on the page
// once talos starts again.
export const stopService = (): void => {
  const service = installedService();
  if (!service.isRunning()) return say("already stopped");
  if (!service.stop()) throw cliError("the system wouldn't stop it");
  say("stopped; it starts again at the next login, or with talos service start");
};

// install.sh does the work, so an update and a fresh install are one path. It
// then runs `talos service install` from the new copy: the machine ends up
// updated and running in the background, whatever it had before (pairing
// first if it must).
export const updateTalos = (): void => {
  if (!isInstalledCopy()) throw cliError("this copy runs from a git checkout", "git pull");
  const env = { ...process.env, TALOS_HOME: TALOS_FOLDER, TALOS_INSTALL_SERVICE: "1" };
  const updated = Bun.spawnSync(["sh", "-c", `curl -fsSL ${INSTALL_SCRIPT_URL} | sh`], { stdin: "inherit", stdout: "inherit", stderr: "inherit", env });
  if (updated.exitCode !== 0) throw cliError("the update didn't finish", "talos update");
};

// What `talos status` shows, each fact gathered where it lives.
export type StatusFacts = {
  version: string;
  serverUrl: string | null;
  machineName: string | null;
  service: "not-installed" | "running" | "stopped" | "unsupported";
  connection: { machineName: string; isConnected: boolean } | null;
  sessionCount: number | null;
};

export const formatStatus = ({ version, serverUrl, machineName, service, connection, sessionCount }: StatusFacts): string => {
  const serviceText = { "not-installed": "not set up (talos service install)", running: "running in the background", stopped: "stopped (talos service start)", unsupported: "not on this system" }[service];
  const connectionText = !connection ? "talos isn't running" : connection.isConnected ? `connected as ${connection.machineName}` : "trying to connect";
  const rows: [string, string][] = [
    ["version", version],
    ["server", serverUrl ?? "not set (TALOS_SERVER_URL)"],
    ["machine", machineName ? `paired as ${machineName}` : "not paired"],
    ["service", serviceText],
    ["connection", connectionText],
    ["sessions", sessionCount === null ? "session runner not running" : `${sessionCount} running`],
  ];
  return rows.map(([label, value]) => `  ${label.padEnd(12)}${value}`).join("\n");
};

export const talosVersion = (): string => {
  if (isInstalledCopy()) return readFileSync(join(INSTALLED_APP_FOLDER, "VERSION"), "utf8").trim().slice(0, 7);
  const commit = outputOf(["git", "-C", dirname(INDEX_SCRIPT), "rev-parse", "--short", "HEAD"]).trim();
  return `${commit || "unknown"} (git checkout)`;
};

// The running talos says whether it's connected, on the same local address
// the page's "This machine" panel reads. Nothing answers when it isn't running.
const readConnection = async (): Promise<StatusFacts["connection"]> => {
  const answer = await fetch(`http://${LOCAL_STATUS_HOST}:${LOCAL_STATUS_PORT}${LOCAL_STATUS_ROUTE}`, { signal: AbortSignal.timeout(LOCAL_STATUS_WAIT_MS) }).catch(() => null);
  const status = answer?.ok ? ((await answer.json().catch(() => null)) as Partial<LocalStatus> | null) : null;
  return status && typeof status.machineName === "string" ? { machineName: status.machineName, isConnected: status.isConnected === true } : null;
};

const readServiceState = (): StatusFacts["service"] => {
  const service = SERVICES[process.platform];
  if (!service) return "unsupported";
  if (!existsSync(service.file)) return "not-installed";
  return service.isRunning() ? "running" : "stopped";
};

export const readStatus = async (): Promise<StatusFacts> => {
  const serverUrl = process.env[ENV_KEYS.serverUrl] || null;
  const credentials = serverUrl ? await readCredentials(serverUrl) : null;
  const sessions = connectToSessions({ home: TALOS_FOLDER, runnerScript: RUNNER_SCRIPT });
  const sessionCount = (await sessions.isRunning()) ? (await sessions.sessions().catch(() => [])).length : null;
  return {
    version: talosVersion(),
    serverUrl,
    machineName: credentials?.machineName ?? (credentials ? "this machine" : null),
    service: readServiceState(),
    connection: await readConnection(),
    sessionCount,
  };
};

export const showStatus = async (flags: Flags): Promise<void> => {
  const facts = await readStatus();
  if (flags.json) return say(JSON.stringify(facts, null, 2));
  say(`talos\n${formatStatus(facts)}`);
};
