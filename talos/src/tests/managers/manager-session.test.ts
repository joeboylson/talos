// The red-team manager as a session (docs/LOOP_PLAN.md, section 6 "Proof"):
// `talos managers fixer start` run as a script runs it, with a scratch
// TALOS_HOME, a fake server and a fake session runner that keeps what the
// session was started with. Then the session's own hook (the command line in
// its settings) and its own talos (with its environment) are tried as its
// Claude Code would: other commands, another identity, and edits outside its
// claimed folder must all be turned down. No Claude Code runs:
// `make managers-guard` checks a real one.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = realpathSync(mkdtempSync(join(tmpdir(), "talos-manager-session-")));
const home = join(root, "talos");
const work = join(root, "work");
const outside = join(root, "outside");
const started = join(root, "started.json");
const stopped = join(root, "stopped.log");
[home, work, outside].forEach((path) => mkdirSync(path, { recursive: true, mode: 0o700 }));
writeFileSync(join(home, "folders.json"), JSON.stringify([{ folderName: "work", path: work }]));

const TOKEN = "fixer-token-0123456789";
const serverCalls: string[] = [];
const SETTINGS = { name: "fixer", board: "site", scope: {}, workers: false, except: [], limits: { hours: 1 } };
const server = Bun.serve({
  port: 0,
  routes: {
    "/api/managers/fixer/start": { POST: () => (serverCalls.push("start"), Response.json({ settings: SETTINGS, token: TOKEN })) },
    "/api/managers/fixer/stop": { POST: async (request) => (serverCalls.push(`stop ${await request.text()}`), Response.json({ name: "fixer" })) },
    "/api/managers/fixer/tasks/B1/report": { POST: () => Response.json({ code: "invalid", reason: "that report isn't FHIR" }, { status: 400 }) },
  },
});
const serverUrl = `ws://localhost:${server.port}`;
writeFileSync(join(home, "credentials.json"), JSON.stringify({ serverUrl, machineKey: "machine-key", machineName: "mac" }));

const src = new URL("../..", import.meta.url).pathname;
const script = join(root, "run.ts");
writeFileSync(
  script,
  `
  import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
  import { describeError, parseArgs } from ${JSON.stringify(join(src, "cli.ts"))};
  import { parseCommand } from ${JSON.stringify(join(src, "commands.ts"))};
  import { runManagersCommand } from ${JSON.stringify(join(src, "managers/managers-commands.ts"))};
  import { REAL_BOARDS_DEPS } from ${JSON.stringify(join(src, "boards/index.ts"))};
  const startedFile = ${JSON.stringify(started)};
  const sessions = {
    ensureRunning: async () => {},
    isRunning: async () => true,
    sessions: async () => (existsSync(startedFile) ? [{ sessionId: JSON.parse(readFileSync(startedFile, "utf8")).sessionId }] : []),
    start: async (sessionId, folderName, path, options) => {
      if (process.env.FAIL_START) throw new Error("the runner went away");
      writeFileSync(startedFile, JSON.stringify({ sessionId, folderName, path, options }));
      return { ok: true };
    },
    send: async (sessionId, text) => (appendFileSync(startedFile + ".sent", text), { ok: true }),
    stop: async (sessionId) => (appendFileSync(${JSON.stringify(stopped)}, sessionId + "\\n"), { ok: true }),
  };
  const { words, flags } = parseArgs(process.argv.slice(2));
  await runManagersCommand(parseCommand(words), flags, REAL_BOARDS_DEPS, sessions).catch((error) => {
    const { text, exitCode } = describeError(error, false);
    console.error(text);
    process.exitCode = exitCode;
  });
  `,
);

const baseEnv = { PATH: process.env.PATH ?? "", HOME: root, TALOS_HOME: home, TALOS_SERVER_URL: serverUrl };
// Not spawnSync: the fake server answers in this process, so it mustn't block.
const runScript = async (...args: string[]) => runScriptWith(baseEnv, ...args);
const runScriptWith = async (env: Record<string, string>, ...args: string[]) => {
  const ran = Bun.spawn([process.execPath, script, ...args], { env, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([new Response(ran.stdout).text(), new Response(ran.stderr).text(), ran.exited]);
  return { exitCode, stdout, stderr };
};

type Locked = { tools: string[]; allowedTools: string[]; settings: { hooks: { PreToolUse: { hooks: { command: string }[] }[] }; permissions: { deny: string[] } }; env: Record<string, string>; stopAfterMs: number };
const startedWith = (): { sessionId: string; path: string; options: { locked: Locked } } => JSON.parse(readFileSync(started, "utf8"));

const failedStart = { exitCode: -1, stderr: "", calls: [] as string[], hasFile: true };
beforeAll(async () => {
  const failed = await runScriptWith({ ...baseEnv, FAIL_START: "1" }, "managers", "fixer", "start", work, "--confirm-edit", work);
  Object.assign(failedStart, { exitCode: failed.exitCode, stderr: failed.stderr, calls: [...serverCalls], hasFile: existsSync(join(home, "managers", "fixer.json")) });
  const ran = await runScript("managers", "fixer", "start", work, "--confirm-edit", work);
  if (ran.exitCode !== 0) throw new Error(ran.stderr);
});
afterAll(() => {
  server.stop(true);
  rmSync(root, { recursive: true, force: true });
});

// What the session's Claude Code runs before each tool call, with the
// session's own environment.
const sessionEnv = () => ({ ...baseEnv, ...startedWith().options.locked.env });
const hook = (tool: string, input: Record<string, unknown>, env: Record<string, string> = sessionEnv()): string => {
  const command = startedWith().options.locked.settings.hooks.PreToolUse[0]!.hooks[0]!.command;
  const ran = Bun.spawnSync(["sh", "-c", command], { env, cwd: work, stdin: Buffer.from(JSON.stringify({ tool_name: tool, tool_input: input, cwd: work })) });
  expect(ran.exitCode).toBe(0);
  return ran.stdout.toString();
};
const isDenied = (answer: string): boolean => JSON.parse(answer || "{}").hookSpecificOutput?.permissionDecision === "deny";
const talosAsSession = (...args: string[]) => {
  const ran = Bun.spawnSync([process.execPath, join(src, "index.ts"), ...args], { env: sessionEnv(), cwd: work, stdin: "ignore" });
  return { exitCode: ran.exitCode, stderr: ran.stderr.toString() };
};

describe("a manager session", () => {
  test("one that fails to start is stopped on the server (that run only), and its file goes", () => {
    expect(failedStart).toMatchObject({ exitCode: 1, stderr: expect.stringContaining("the runner went away"), hasFile: false });
    expect(failedStart.calls).toEqual(["start", expect.stringMatching(/^stop \{"sessionId":"[0-9a-f-]+"\}$/)]);
  });

  test("starts locked: its tools, no agents, its hook, its time, and its token only in its environment", () => {
    const { path, options } = startedWith();
    const { locked } = options;
    expect(path).toBe(work);
    expect(locked.tools).toEqual(["Bash", "Read", "Grep", "Glob", "Edit", "Write"]);
    expect(locked.allowedTools).toEqual(["Bash(talos managers fixer:*)", "Edit", "Write"]);
    expect(locked.settings.permissions.deny).toEqual(["Agent", "Task"]);
    expect(locked.stopAfterMs).toBe(3_600_000);
    expect(locked.env).toEqual({ TALOS_MANAGER_NAME: "fixer", TALOS_MANAGER_TOKEN: TOKEN });
    const firstMessage = readFileSync(`${started}.sent`, "utf8");
    expect(firstMessage).toContain('You are the manager "fixer"');
    expect(JSON.stringify({ ...locked, env: {} }) + firstMessage).not.toContain(TOKEN);
    expect(serverCalls).toContain("start");
  });

  test.each([
    "talos tasks B1 release",
    "talos tasks B1 signal go-ahead",
    "talos managers fixer stop",
    "talos sessions start .",
    "talos workers start . do-it",
    "bash -c 'talos managers fixer next'",
  ])("its hook turns down another command: %p", (command) => {
    expect(isDenied(hook("Bash", { command }))).toBe(true);
  });

  test.each(["tasks B1 release flaky", "managers fixer stop", "managers other next", "sessions start .", "boards add mine --workflow x.yaml"])("its own talos turns down: talos %s", (typed) => {
    expect(talosAsSession(...typed.split(" "))).toEqual({ exitCode: 1, stderr: expect.stringContaining("a manager runs only its own commands: talos managers fixer") });
  });

  test("it can't change who it is", () => {
    expect(isDenied(hook("Bash", { command: "TALOS_MANAGER_NAME=other talos managers other next" }))).toBe(true);
    expect(isDenied(hook("Bash", { command: "talos managers other next" }))).toBe(true);
    // A hook (or a talos) run as another manager, with this one's token, is no manager at all.
    const asOther = { ...sessionEnv(), TALOS_MANAGER_NAME: "other" };
    expect(isDenied(hook("Read", { file_path: join(work, "a.ts") }, asOther))).toBe(true);
    expect(isDenied(hook("Bash", { command: "talos managers other next" }, asOther))).toBe(true);
  });

  test.each([
    ["Write", { file_path: join(outside, "note.md") }],
    ["Write", { file_path: join(work, "README.md") }],
    ["Edit", { file_path: "../outside/note.md" }],
    ["Write", { file_path: join(home, "managers", "fixer.json") }],
    ["Agent", { prompt: "do it for me" }],
    ["mcp__talos__show_image", { path: "/etc/passwd", caption: "x" }],
  ])("its hook turns down %s %p (it has claimed nothing)", (tool, input) => {
    expect(isDenied(hook(tool, input))).toBe(true);
  });

  test("what it may do goes through: its own commands, its suggestion file, looking, and talos's decisions", () => {
    expect(hook("Bash", { command: "talos managers fixer next" })).toBe("");
    expect(hook("Bash", { command: "talos managers fixer suggest talos-suggestion.json" })).toBe("");
    expect(hook("Write", { file_path: join(work, "talos-suggestion.json") })).toBe("");
    expect(hook("Read", { file_path: join(work, "a.ts") })).toBe("");
    expect(hook("mcp__talos__ask_decision", { question: "q1: ship it?", choices: ["yes", "no"] })).toBe("");
  });

  test("its hook, if talos itself fails, turns the call down (exit 2) rather than letting it through", () => {
    const command = startedWith().options.locked.settings.hooks.PreToolUse[0]!.hooks[0]!.command.replace(join(src, "index.ts"), join(root, "missing.ts"));
    const ran = Bun.spawnSync(["sh", "-c", command], { env: sessionEnv(), cwd: work, stdin: Buffer.from("{}") });
    expect(ran.exitCode).toBe(2);
    expect(ran.stderr.toString()).toContain("talos manager hook failed");
  });

  test("a refused report ends its claim here too, so its edits there stop", async () => {
    const file = join(home, "managers", "fixer.json");
    const claim = { path: work, can: "edit", untilIso: "2999-01-01T00:00:00.000Z" };
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), claims: { B1: claim } }));
    expect(hook("Write", { file_path: join(work, "src.ts") })).toBe("");
    writeFileSync(join(work, "talos-report-B1.json"), "{}");
    const reported = await runScriptWith(sessionEnv(), "managers", "fixer", "report", "B1", join(work, "talos-report-B1.json"));
    expect(reported).toMatchObject({ exitCode: 1, stderr: expect.stringContaining("that report isn't FHIR") });
    expect(JSON.parse(readFileSync(file, "utf8")).claims).toEqual({});
    expect(isDenied(hook("Write", { file_path: join(work, "src.ts") }))).toBe(true);
  });

  test("a session that ended while the server couldn't be reached keeps its file, so the server is told later", async () => {
    const ending = join(root, "end.ts");
    writeFileSync(ending, `
      import { endManagerSession } from ${JSON.stringify(join(src, "managers/managers-commands.ts"))};
      await endManagerSession(${JSON.stringify(startedWith().sessionId)}, async () => { throw new Error("offline"); }).catch(() => {});
    `);
    expect(Bun.spawnSync([process.execPath, ending], { env: baseEnv }).exitCode).toBe(0);
    expect(existsSync(join(home, "managers", "fixer.json"))).toBe(true);
  });

  test("stopping it stops its session and the server's token, and its file goes", async () => {
    const { sessionId } = startedWith();
    expect(await runScript("managers", "fixer", "stop")).toMatchObject({ exitCode: 0, stdout: "stopped fixer\n" });
    expect(readFileSync(stopped, "utf8")).toBe(`${sessionId}\n`);
    expect(serverCalls.at(-1)).toBe("stop ");
    expect(existsSync(join(home, "managers", "fixer.json"))).toBe(false);
    // Its hook denies everything now.
    expect(isDenied(hook("Read", { file_path: join(work, "a.ts") }))).toBe(true);
  });
});
