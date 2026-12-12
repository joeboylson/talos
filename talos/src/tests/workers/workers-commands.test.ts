import { afterAll, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEADLINE_GRACE_MS } from "../../workers/constants";

// The workers commands as a script runs them, each in a process of its own
// with a scratch TALOS_HOME and a fake runWorker: no Claude Code ever runs.
const root = realpathSync(mkdtempSync(join(tmpdir(), "talos-workers-")));
const home = join(root, "talos");
const web = join(root, "web");
const outside = join(root, "outside");
const calls = join(root, "calls.log");
mkdirSync(home, { recursive: true, mode: 0o700 });
mkdirSync(web);
mkdirSync(outside);
writeFileSync(join(home, "folders.json"), JSON.stringify([{ folderName: "web", path: web }]));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const MESSAGE = "MESSAGE-TEXT find the bug";
const REPLY = "REPLY-TEXT here it is";
const LOGIN = "dummy-login-work-0123456789";
const src = new URL("../..", import.meta.url).pathname;
const script = join(root, "run.ts");
writeFileSync(
  script,
  `
  import { appendFileSync } from "node:fs";
  import { spawn } from "node:child_process";
  import { describeError, parseArgs } from ${JSON.stringify(join(src, "cli.ts"))};
  import { parseCommand } from ${JSON.stringify(join(src, "commands.ts"))};
  import { runWorkersCommand } from ${JSON.stringify(join(src, "workers/workers-commands.ts"))};
  const [mode, ...argv] = process.argv.slice(2);
  // finish: ends at once, with a reply, a turned-down call and usage. hold:
  // starts a sleeping process group and waits to be stopped.
  const runWorker = async (input) => {
    const { env, set, folder, settings, model, effort } = input;
    appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ folder, tools: set.tools, settings, model, effort, hasLogin: env.CLAUDE_CODE_OAUTH_TOKEN === ${JSON.stringify(LOGIN)}, hasSessionMark: "CLAUDE_CODE_SESSION_ID" in env, hasManagerToken: "TALOS_MANAGER_TOKEN" in env || "TALOS_MANAGER_NAME" in env }) + "\\n");
    if (mode === "hold") {
      const child = spawn("sleep", ["60"], { detached: true, stdio: "ignore" });
      input.onStarted(child.pid);
      await new Promise((done) => (input.signal.aborted ? done() : input.signal.addEventListener("abort", done)));
      process.kill(-child.pid, "SIGKILL");
      return { outcome: "stopped", cause: "killed", reply: "", turnedDown: [], toolsOffered: [...set.tools], usage: null, seconds: 1 };
    }
    return {
      outcome: "finished",
      reply: ${JSON.stringify(REPLY)},
      turnedDown: [{ tool: "Read", input: "/etc/passwd", reason: "outside the folder" }],
      toolsOffered: [...set.tools],
      usage: { five_hour: { percent: 50, resetsAtMs: null } },
      seconds: 2,
    };
  };
  const deps = { runWorker, findClaudeCode: () => "/usr/bin/true", readStdin: () => Bun.stdin.text() };
  const { words, flags } = parseArgs(argv);
  await runWorkersCommand(parseCommand(words), flags, deps).catch((error) => {
    const { text, exitCode } = describeError(error, false);
    console.error(text);
    process.exit(exitCode);
  });
`,
);

const env = { ...process.env, TALOS_HOME: home, CLAUDE_CODE_SESSION_ID: "claude-conversation-1", TALOS_MANAGER_NAME: "fixer", TALOS_MANAGER_TOKEN: "fixer-token" };
const talos = (mode: "finish" | "hold", ...argv: string[]) => {
  const ran = Bun.spawnSync([process.execPath, script, mode, ...argv], { env, stdin: "ignore" });
  return { stdout: ran.stdout.toString(), stderr: ran.stderr.toString(), exitCode: ran.exitCode };
};
const workersFolder = join(home, "workers");
const records = () => (existsSync(workersFolder) ? readdirSync(workersFolder).filter((file) => /^slot-\d\.json$/.test(file)) : []);
const waitFor = async (isDone: () => boolean, limitMs = 10_000): Promise<void> => {
  const giveUpAt = Date.now() + limitMs;
  while (!isDone()) {
    if (Date.now() > giveUpAt) throw new Error("waited too long");
    await Bun.sleep(50);
  }
};
const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

test("a worker in a folder that isn't allowed doesn't start, and nothing is offered", () => {
  const ran = talos("finish", "workers", "start", outside, MESSAGE, "--json");
  expect(ran.exitCode).toBe(1);
  expect(JSON.parse(ran.stdout)).toMatchObject({ outcome: "not-started", cause: "folder" });
  expect(ran.stderr).toContain("isn't in a folder this machine allows");
  expect(ran.stderr).not.toContain("folders add");
  expect(existsSync(calls)).toBe(false);
});

test("a finished worker: the reply on stdout, a summary on stderr, and the --json report", () => {
  const plain = talos("finish", "workers", "start", "web", MESSAGE, "--name", "plain-one");
  expect(plain).toMatchObject({ exitCode: 0, stdout: `${REPLY}\n` });
  expect(plain.stderr).toContain("worker plain-one finished; 2s; on this machine's own login; turned down 1: Read /etc/passwd");

  const json = talos("finish", "workers", "start", join(web), MESSAGE, "--json", "--from-session", "talos-session-1");
  expect(json.exitCode).toBe(0);
  const report = JSON.parse(json.stdout);
  expect(Object.keys(report)).toEqual(["id", "name", "folder", "can", "toolsOffered", "account", "outcome", "reply", "turnedDown", "seconds", "fromSession"]);
  expect(report).toMatchObject({ folder: "web", can: "read", toolsOffered: ["Read", "Grep", "Glob"], account: null, outcome: "finished", reply: REPLY, fromSession: { claude: "claude-conversation-1", talos: "talos-session-1" } });
  expect(report.name).toMatch(/^web-[a-z0-9]{4}$/);

  const call = JSON.parse(readFileSync(calls, "utf8").split("\n")[0]!);
  // The caller's conversation id is noted, never passed on; nor is a manager's token.
  expect(call).toMatchObject({ folder: web, tools: ["Read", "Grep", "Glob"], hasSessionMark: false, hasManagerToken: false });
});

test("the ended list: private, newest first, never the message or the reply, and by session", () => {
  const file = join(workersFolder, "ended.jsonl");
  expect(statSync(file).mode & 0o777).toBe(0o600);
  const text = readFileSync(file, "utf8");
  expect(text).not.toContain("MESSAGE-TEXT");
  expect(text).not.toContain("REPLY-TEXT");

  const ended = JSON.parse(talos("finish", "workers", "--ended", "--json").stdout);
  expect(ended.map(({ outcome }: { outcome: string }) => outcome)).toEqual(["finished", "finished", "not-started"]);
  expect(ended[0]).toMatchObject({ can: "read", tools: ["Read", "Grep", "Glob"], turnedDown: 1, fromSession: { talos: "talos-session-1" } });
  const fromSession = JSON.parse(talos("finish", "workers", "--ended", "--session", "talos-session-1", "--json").stdout);
  expect(fromSession).toHaveLength(1);
});

test("a worker that edits needs the folder's exact path confirmed", () => {
  const unconfirmed = talos("finish", "workers", "start", "web", MESSAGE, "--can", "edit");
  expect(unconfirmed.exitCode).toBe(1);
  expect(unconfirmed.stderr).toContain("needs the folder's exact real path");
  expect(talos("finish", "workers", "start", "web", MESSAGE, "--can", "edit", "--confirm-edit", outside)).toMatchObject({ exitCode: 1, stderr: expect.stringContaining("isn't the folder's exact real path") });

  const confirmed = talos("finish", "workers", "start", "web", MESSAGE, "--can", "edit", "--confirm-edit", web, "--json");
  expect(confirmed.exitCode).toBe(0);
  expect(confirmed.stderr).toContain("It can leave files that run later");
  expect(JSON.parse(confirmed.stdout)).toMatchObject({ can: "edit", toolsOffered: ["Read", "Grep", "Glob", "Edit", "Write", "NotebookEdit"] });
});

test("--model and --effort reach Claude Code, the report and the ended list", () => {
  const alias = talos("finish", "workers", "start", "web", MESSAGE, "--model", "haiku", "--effort", "xhigh", "--name", "with-alias", "--json");
  expect(alias.exitCode).toBe(0);
  expect(JSON.parse(alias.stdout)).toMatchObject({ model: "haiku", effort: "xhigh" });
  expect(talos("finish", "workers", "start", "web", MESSAGE, "--model", "claude-sonnet-5-5", "--name", "with-id").exitCode).toBe(0);
  const lastCalls = readFileSync(calls, "utf8").trim().split("\n").slice(-2).map((line) => JSON.parse(line));
  expect(lastCalls[0]).toMatchObject({ model: "haiku", effort: "xhigh" });
  expect(lastCalls[1]).toMatchObject({ model: "claude-sonnet-5-5" });
  expect(lastCalls[1]).not.toHaveProperty("effort");
  const ended = JSON.parse(talos("finish", "workers", "--ended", "--json").stdout);
  expect(ended.find(({ name }: { name: string }) => name === "with-alias")).toMatchObject({ model: "haiku", effort: "xhigh" });
});

test("typed wrong exits 2", () => {
  expect(talos("finish", "workers", "start", "web", MESSAGE, "--model", "gpt-5")).toMatchObject({ exitCode: 2, stderr: expect.stringContaining("--model is sonnet, opus, haiku, fable or a full model id") });
  expect(talos("finish", "workers", "start", "web", MESSAGE, "--effort", "huge")).toMatchObject({ exitCode: 2, stderr: expect.stringContaining("--effort is low, medium, high, xhigh, max") });
  expect(talos("finish", "workers", "start", "web", MESSAGE, "--can", "bash").exitCode).toBe(2);
  expect(talos("finish", "workers", "start", "web", MESSAGE, "--timeout", "3h").exitCode).toBe(2);
  expect(talos("finish", "workers", "start", "web", MESSAGE, "--name", "Not A Name").exitCode).toBe(2);
  expect(talos("finish", "workers", "start", "web", MESSAGE, "--name", "start")).toMatchObject({ exitCode: 2, stderr: expect.stringContaining("can't be called start") });
  expect(talos("finish", "workers", "start", "web").exitCode).toBe(2);
});

test("4 workers at once: a 5th is busy, one stopped frees its slot", async () => {
  const holders = ["h1", "h2", "h3", "h4"].map((name) => Bun.spawn([process.execPath, script, "hold", "workers", "start", "web", MESSAGE, "--name", name], { env, stdin: "ignore", stdout: "pipe", stderr: "pipe" }));
  await waitFor(() => records().length === 4 && records().every((file) => JSON.parse(readFileSync(join(workersFolder, file), "utf8")).processGroup !== null));

  const running = JSON.parse(talos("finish", "workers", "--json").stdout);
  expect(running.map(({ name }: { name: string }) => name).sort()).toEqual(["h1", "h2", "h3", "h4"]);

  const busy = talos("finish", "workers", "start", "web", MESSAGE, "--json");
  expect(busy.exitCode).toBe(1);
  expect(JSON.parse(busy.stdout)).toMatchObject({ outcome: "not-started", cause: "busy" });

  expect(talos("finish", "workers", "start", "web", MESSAGE, "--name", "h1").exitCode).toBe(1);
  const stopped = talos("finish", "workers", "h1", "stop");
  expect(stopped).toMatchObject({ exitCode: 0, stdout: "stopped h1\n" });
  expect(await holders[0]!.exited).toBe(1);
  expect(await new Response(holders[0]!.stderr).text()).toContain("worker h1 stopped: it was stopped");
  expect(talos("finish", "workers", "start", "web", MESSAGE).exitCode).toBe(0);

  expect(talos("finish", "workers", "nobody", "stop").exitCode).toBe(1);
  ["h2", "h3", "h4"].forEach((name) => expect(talos("finish", "workers", name, "stop").exitCode).toBe(0));
  await Promise.all(holders.map((holder) => holder.exited));
  expect(records()).toEqual([]);
}, 30_000);

test("a worker's deadline counts from when it starts, not from before its message came in", async () => {
  const late = Bun.spawn([process.execPath, script, "hold", "workers", "start", "web", "--name", "late", "--timeout", "1s"], { env, stdin: "pipe", stdout: "pipe", stderr: "pipe" });
  await Bun.sleep(1500);
  const sentAtMs = Date.now();
  late.stdin.write(MESSAGE);
  late.stdin.end();
  await waitFor(() => records().length === 1);
  const record = JSON.parse(readFileSync(join(workersFolder, records()[0]!), "utf8"));
  expect(record.deadlineMs).toBeGreaterThanOrEqual(sentAtMs + 1000 + DEADLINE_GRACE_MS);
  expect(talos("finish", "workers", "late", "stop").exitCode).toBe(0);
  await late.exited;
  expect(records()).toEqual([]);
});

test("the sweep kills a worker whose talos is gone, and frees its slot", async () => {
  const sleeper = spawn("sleep", ["60"], { detached: true, stdio: "ignore" });
  const exited = new Promise((done) => sleeper.on("exit", done));
  const gone = Bun.spawnSync(["/usr/bin/true"]).pid;
  const record = { slot: 0, id: "x", name: "left-over", folder: "web", path: web, can: "read", account: null, ownerPid: gone, processGroup: sleeper.pid, startedAtMs: 0, deadlineMs: Date.now() + 3_600_000 };
  writeFileSync(join(workersFolder, "slot-0.json"), JSON.stringify(record));
  expect(isAlive(sleeper.pid!)).toBe(true);

  const listed = talos("finish", "workers", "--json");
  expect(listed.stderr).toContain("ended leftover workers: left-over");
  expect(JSON.parse(listed.stdout)).toEqual([]);
  await exited;
  expect(records()).toEqual([]);
});

// A process group of another user's, which this one can't signal.
const othersGroup = Bun.spawnSync(["ps", "-axo", "pgid=,uid="]).stdout.toString().split("\n").map((line) => line.trim().split(/\s+/).map(Number)).find(([group, uid]) => group > 1 && uid !== process.getuid!())?.[0];

test.skipIf(othersGroup === undefined || process.getuid!() === 0)("the sweep frees a slot whose group id now belongs to another user's program", () => {
  const gone = Bun.spawnSync(["/usr/bin/true"]).pid;
  const record = { slot: 0, id: "x", name: "reused", folder: "web", path: web, can: "read", account: null, ownerPid: gone, processGroup: othersGroup, startedAtMs: 0, deadlineMs: Date.now() + 3_600_000 };
  writeFileSync(join(workersFolder, "slot-0.json"), JSON.stringify(record));
  const listed = talos("finish", "workers", "--json");
  expect(listed.exitCode).toBe(0);
  expect(listed.stderr).toContain("ended leftover workers: reused");
  expect(records()).toEqual([]);
});

test("a worker's account: none with room is refused; one with room runs on its login and its usage is handed on", () => {
  const resetsAtMs = Date.now() + 3_600_000;
  writeFileSync(join(home, "accounts.json"), JSON.stringify({ accounts: [{ name: "work", token: LOGIN, savedAtMs: 1 }], auto: null, held: null }));
  const stateAt = (percent: number) => ({ current: "work", reason: "pinned", usage: { work: { readAtMs: 1, limits: { "five-hour": { percent, resetsAtMs } } } }, problems: {}, refused: [], hits: [] });
  writeFileSync(join(home, "account-state.json"), JSON.stringify(stateAt(100)));

  const full = talos("finish", "workers", "start", "web", MESSAGE, "--json");
  expect(full.exitCode).toBe(1);
  expect(JSON.parse(full.stdout)).toMatchObject({ outcome: "not-started", cause: "no-room" });

  writeFileSync(join(home, "account-state.json"), JSON.stringify(stateAt(10)));
  const ran = talos("finish", "workers", "start", "web", MESSAGE, "--json");
  expect(ran.stdout + ran.stderr).not.toContain(LOGIN);
  expect(JSON.parse(ran.stdout)).toMatchObject({ outcome: "finished", account: "work" });
  expect(ran.stderr).toContain("on work");
  expect(JSON.parse(readFileSync(calls, "utf8").trim().split("\n").at(-1)!)).toMatchObject({ hasLogin: true });
  const state = JSON.parse(readFileSync(join(home, "account-state.json"), "utf8"));
  expect(state.usage.work.limits["five-hour"]).toEqual({ percent: 50, resetsAtMs: null });
  expect(state.usage.work.readAtMs).toBeGreaterThan(1);
});
