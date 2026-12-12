import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildLaunchAgentPlist, buildSystemdUnit, formatStatus, launcherIn, oldConnectIds, processIdIn, readProgramArguments, reloadLaunchAgent, serviceArguments, UNLOAD_CHECKS } from "../../service";

const specOf = (programArguments: string[], environment: Record<string, string> = {}) => ({ programArguments, environment, logFile: "/Users/joe/.talos/talos.log" });
const TALOS = ["/bin/bun", "--env-file=/Users/joe/.talos/talos.env", "/Users/joe/.talos/app/talos/src/index.ts"];

test("the launch agent runs talos at login and again whenever it stops, logging to talos's folder", () => {
  const plist = buildLaunchAgentPlist(specOf(TALOS, { PATH: "/opt/homebrew/bin:/usr/bin" }));
  expect(plist).toContain("<key>Label</key><string>local.talos</string>");
  expect(plist).toContain(`<key>ProgramArguments</key><array>${TALOS.map((word) => `<string>${word}</string>`).join("")}</array>`);
  expect(plist).toContain("<key>EnvironmentVariables</key><dict><key>PATH</key><string>/opt/homebrew/bin:/usr/bin</string></dict>");
  expect(plist).toContain("<key>RunAtLoad</key><true/>");
  expect(plist).toContain("<key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>");
  expect(plist).toContain("<key>StandardErrorPath</key><string>/Users/joe/.talos/talos.log</string>");
});

// A folder named with & or < (this repo lives under "@") stays one argument.
test("a launch agent path with characters XML treats specially reads back as it was", () => {
  const plist = buildLaunchAgentPlist(specOf(["/Users/joe/a & b/<x>/index.ts"]));
  expect(plist).toContain("<string>/Users/joe/a &amp; b/&lt;x&gt;/index.ts</string>");
  // plutil reads it back as macOS would, so that part runs only on macOS.
  if (!Bun.which("plutil")) return;
  const parsed = Bun.spawnSync(["plutil", "-convert", "json", "-o", "-", "-"], { stdin: new TextEncoder().encode(plist) });
  if (parsed.exitCode === 0) expect(JSON.parse(parsed.stdout.toString()).ProgramArguments).toEqual(["/Users/joe/a & b/<x>/index.ts"]);
});

test("the systemd unit runs talos at login and again whenever it stops, logging to talos's folder", () => {
  const unit = buildSystemdUnit(specOf(TALOS, { PATH: "/usr/local/bin:/usr/bin" }));
  expect(unit).toContain(`ExecStart=${TALOS.map((word) => `"${word}"`).join(" ")}`);
  expect(unit).toContain('Environment="PATH=/usr/local/bin:/usr/bin"');
  expect(unit).toContain("Restart=on-failure");
  expect(unit).toContain("StandardOutput=append:/Users/joe/.talos/talos.log");
  expect(unit).toContain("WantedBy=default.target");
});

// systemd would read % as the start of one of its specifiers, and a quote or
// backslash as the end of the word.
test("a systemd path with spaces, quotes or % stays one word, as it was", () => {
  expect(buildSystemdUnit(specOf(['/home/joe/my "code"/100%/index.ts']))).toContain('ExecStart="/home/joe/my \\"code\\"/100%%/index.ts"');
});

const facts = { version: "9f4c0a4", serverUrl: "wss://talos.example", machineName: "atlas", service: "running" as const, connection: { machineName: "atlas", isConnected: true }, sessionCount: 2 };

test("status says where the machine stands, one fact a line", () => {
  expect(formatStatus(facts).split("\n").map((line) => line.trim().replace(/\s+/, " | "))).toEqual([
    "version | 9f4c0a4",
    "server | wss://talos.example",
    "machine | paired as atlas",
    "service | running in the background",
    "connection | connected as atlas",
    "sessions | 2 running",
  ]);
});

test("status says what to run when something isn't set up or running", () => {
  const lines = formatStatus({ ...facts, serverUrl: null, machineName: null, service: "not-installed", connection: null, sessionCount: null });
  expect(lines).toContain("not set (TALOS_SERVER_URL)");
  expect(lines).toContain("not paired");
  expect(lines).toContain("not set up (talos service install)");
  expect(lines).toContain("talos isn't running");
  expect(lines).toContain("session runner not running");
  expect(formatStatus({ ...facts, service: "stopped", connection: { machineName: "atlas", isConnected: false } })).toContain("trying to connect");
});

const LAUNCHER = "/Users/joe/bin/fda-launcher";
test("a launcher put first stays first, however often the file is written", () => {
  expect(launcherIn([LAUNCHER, ...TALOS, "connect"])).toEqual([LAUNCHER]);
  expect(launcherIn([...launcherIn([LAUNCHER, ...TALOS]), ...TALOS])).toEqual([LAUNCHER]);
  expect(launcherIn([...TALOS, "connect"])).toEqual([]);
  expect(launcherIn([])).toEqual([]);
});

test.skipIf(!Bun.which("plutil"))("the launcher is read from the file itself, and a file that can't be read stops the install", () => {
  const folder = mkdtempSync(join(tmpdir(), "talos-plist-"));
  const file = join(folder, "talos.plist");
  expect(readProgramArguments(file)).toEqual([]);
  writeFileSync(file, buildLaunchAgentPlist(specOf([LAUNCHER, ...TALOS])));
  expect(readProgramArguments(file)).toEqual([LAUNCHER, ...TALOS]);
  writeFileSync(file, "nonsense");
  expect(() => readProgramArguments(file)).toThrow("can't be read");
  rmSync(folder, { recursive: true, force: true });
});

// A made-up launchctl: the job leaves after one number of checks, its process after another.
const fakeLaunchd = (jobGoneAfter: number, processGoneAfter: number, doesLoad = true) => {
  let waits = 0;
  let isUnloading = false;
  const did: string[] = [];
  const steps = {
    processIds: () => (isUnloading ? [] : [42, 43]),
    unload: () => void ((isUnloading = true), did.push("unload")),
    isLoaded: () => !isUnloading || waits < jobGoneAfter,
    // The launcher (42) goes at once; its talos connect (43) can take longer.
    isAlive: (processId: number) => processId === 43 && waits < processGoneAfter,
    load: () => (did.push(`load after ${waits}`), doesLoad),
    wait: async () => void (waits += 1),
  };
  return { steps, did };
};

test("the new file loads only once the old job and its process are both gone", async () => {
  const slowJob = fakeLaunchd(3, 1);
  expect(await reloadLaunchAgent(slowJob.steps)).toBeNull();
  expect(slowJob.did).toEqual(["unload", "load after 3"]);
  const slowProcess = fakeLaunchd(0, 5);
  expect(await reloadLaunchAgent(slowProcess.steps)).toBeNull();
  expect(slowProcess.did).toEqual(["unload", "load after 5"]);
});

test("nothing loads over a job or process that won't go, and each problem says what it is", async () => {
  const stuck = fakeLaunchd(UNLOAD_CHECKS + 1, 0);
  expect((await reloadLaunchAgent(stuck.steps))?.problem).toContain("still loaded");
  expect(stuck.did).toEqual(["unload"]);
  const stuckProcess = fakeLaunchd(0, UNLOAD_CHECKS + 1);
  expect(await reloadLaunchAgent(stuckProcess.steps)).toEqual({ problem: "the old talos is still running (process 43), so the new one wasn't started", fix: "ps -p 43" });
  expect(stuckProcess.did).toEqual(["unload"]);
  expect((await reloadLaunchAgent(fakeLaunchd(0, 0, false).steps))?.problem).toContain("wouldn't start");
});

test("the job's process is read from launchctl's answer", () => {
  expect(processIdIn("gui/501/local.talos = {\n\tstate = running\n\tpid = 812\n}")).toBe(812);
  expect(processIdIn("gui/501/local.talos = {\n\tstate = not running\n}")).toBeNull();
});

test("behind a launcher, talos connect is waited for too, and the session runner never is", () => {
  const script = "/app/src/index.ts";
  const list = ["  812     1 /Users/joe/bin/fda-launcher /bin/bun --env-file=/x /app/src/index.ts connect", "  813   812 /bin/bun --env-file=/x /app/src/index.ts connect", "  900   813 /bin/bun /app/src/session-runner.ts /home"].join("\n");
  expect(oldConnectIds(812, list, script)).toContain(813);
  expect(oldConnectIds(812, list, script)).not.toContain(900);
});

test("a talos connect left over from an earlier try still counts, but another copy's or a terminal's doesn't", () => {
  const list = ["  813     1 /bin/bun --env-file=/x /app/src/index.ts connect", "  820     1 /bin/bun /other/src/index.ts connect", "  830   700 /bin/bun /app/src/index.ts connect", "  900     1 /bin/bun /app/src/session-runner.ts /home"].join("\n");
  expect(oldConnectIds(null, list, "/app/src/index.ts")).toEqual([813]);
});

test("trying again still waits for a talos connect that outlived the job", async () => {
  let isLoaded = true;
  const loads: string[] = [];
  const steps = {
    unload: () => void (isLoaded = false),
    isLoaded: () => isLoaded,
    processIds: () => oldConnectIds(null, "  813     1 /bin/bun /app/src/index.ts connect", "/app/src/index.ts"),
    isAlive: (processId: number) => processId === 813,
    load: () => loads.push("loaded") > 0,
    wait: async () => {},
  };
  const stillRunning = expect.objectContaining({ fix: "ps -p 813" });
  expect([await reloadLaunchAgent(steps), await reloadLaunchAgent(steps), loads]).toEqual([stillRunning, stillRunning, []]);
});

test("what the service runs starts with the old file's launcher, then talos connect", () => {
  const [launcher, ...talos] = serviceArguments([LAUNCHER, ...TALOS, "connect"]);
  expect(launcher).toBe(LAUNCHER);
  expect(talos).toEqual([process.execPath, expect.stringMatching(/^--env-file=/), expect.stringMatching(/\/index\.ts$/), "connect"]);
  expect(serviceArguments([])).toEqual(talos);
  // Its own arguments read back the same way, so the next install keeps it too.
  expect(serviceArguments(serviceArguments([LAUNCHER, ...TALOS]))[0]).toBe(LAUNCHER);
});

// Pairing sends the new machine key to the server's origin, so an address that
// would make it plain http is refused before anything is sent. 0.0.0.0 reaches
// this computer but isn't one of the names ws:// is allowed for.
test("service install refuses a ws:// server that isn't this computer, before pairing", async () => {
  const scratch = mkdtempSync(join(tmpdir(), "talos-service-install-"));
  let requestCount = 0;
  const server = Bun.serve({ hostname: "0.0.0.0", port: 0, fetch: () => (requestCount++, new Response("no", { status: 500 })) });
  try {
    const talos = Bun.spawn([process.execPath, join(import.meta.dir, "../../index.ts"), "service", "install"], {
      env: { ...process.env, HOME: scratch, TALOS_HOME: join(scratch, "talos"), TALOS_SERVER_URL: `ws://0.0.0.0:${server.port}`, CI: "true" },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
    const [exitCode, stderr] = await Promise.all([talos.exited, new Response(talos.stderr).text()]);
    expect([exitCode, requestCount]).toEqual([1, 0]);
    expect(stderr).toContain("TALOS_SERVER_URL must start with wss://");
    expect(existsSync(join(scratch, "talos", "credentials.json"))).toBe(false);
  } finally {
    server.stop(true);
    rmSync(scratch, { recursive: true, force: true });
  }
});
