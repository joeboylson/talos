import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The accounts commands as a script runs them, each in a process of its own
// with a scratch TALOS_HOME, a fake Claude Code and the login piped in. No
// login may show anywhere but the accounts file.
const root = mkdtempSync(join(tmpdir(), "talos-accounts-"));
const home = join(root, "talos");
afterAll(() => rmSync(root, { recursive: true, force: true }));

const LOGIN = "dummy-login-home-0123456789";
const src = new URL("../..", import.meta.url).pathname;
const script = join(root, "run.ts");
writeFileSync(
  script,
  `
  import { parseArgs } from ${JSON.stringify(join(src, "cli.ts"))};
  import { describeError } from ${JSON.stringify(join(src, "cli.ts"))};
  import { parseCommand } from ${JSON.stringify(join(src, "commands.ts"))};
  import { runAccountsCommand } from ${JSON.stringify(join(src, "accounts/accounts-commands.ts"))};
  const [answer, stdinText, ...argv] = process.argv.slice(2);
  // The fake Claude Code's small check: reports usage for any login, refuses
  // it, or fails another way. It notes each run, so a test can count them.
  const runClaudeCode = async (env) => {
    require("node:fs").appendFileSync(${JSON.stringify(join(root, "checks.log"))}, "check\\n");
    if (answer === "refuse") return [JSON.stringify({ type: "result", is_error: true, result: "Failed to authenticate. API Error: 401 authentication_error" })];
    if (answer === "fail") throw new Error("rate limited for " + env.CLAUDE_CODE_OAUTH_TOKEN);
    const unifiedWindows = { five_hour: { utilization: 0.4, resetsAt: Math.round(Date.now() / 1000) + 3600 }, seven_day: { utilization: 0.1 } };
    return [JSON.stringify({ type: "rate_limit_event", rate_limit_info: { status: "allowed", unifiedWindows } })];
  };
  const { words, flags } = parseArgs(argv);
  await runAccountsCommand(parseCommand(words), flags, { runClaudeCode, readStdin: async () => stdinText }).catch((error) => {
    const { text, exitCode } = describeError(error, false);
    console.error(text);
    process.exit(exitCode);
  });
`,
);

const checksRun = () => readFileSync(join(root, "checks.log"), "utf8").split("\n").filter(Boolean).length;

const talos = (answer: "ok" | "refuse" | "fail", ...argv: string[]) => {
  const ran = Bun.spawnSync([process.execPath, script, answer, `${LOGIN}\n`, ...argv], { env: { ...process.env, TALOS_HOME: home }, stdin: "ignore" });
  const said = { stdout: ran.stdout.toString(), stderr: ran.stderr.toString(), exitCode: ran.exitCode };
  expect(said.stdout + said.stderr).not.toContain(LOGIN);
  return said;
};

test("add, list, hold, switch and remove accounts, without a login ever shown", () => {
  expect(talos("ok", "accounts").stderr).toContain("no accounts");

  const noTerminal = talos("ok", "accounts", "add", "home");
  expect(noTerminal.exitCode).toBe(2);
  expect(noTerminal.stderr).toContain("--from-stdin");

  expect(talos("ok", "accounts", "add", "Home Mac", "--from-stdin")).toMatchObject({ exitCode: 2, stderr: expect.stringContaining("talos accounts add home-mac") });

  const refused = talos("refuse", "accounts", "add", "home", "--from-stdin");
  expect(refused).toMatchObject({ exitCode: 1, stderr: expect.stringContaining("refused that login") });
  expect(() => statSync(join(home, "accounts.json"))).toThrow();

  // A read that fails another way (like a rate limit) doesn't stop a login being saved.
  const failed = talos("fail", "accounts", "add", "home", "--from-stdin");
  expect(failed).toMatchObject({ exitCode: 0, stdout: "saved home\n" });
  expect(failed.stderr).toContain("couldn't read home's usage yet (rate limited for [login]); saving it anyway");

  const added = talos("ok", "accounts", "add", "home", "--from-stdin");
  expect(added).toMatchObject({ exitCode: 0, stdout: "replaced the login of home: five-hour 40% (resets in 1h), weekly 10%\n" });
  expect(statSync(join(home, "accounts.json")).mode & 0o777).toBe(0o600);
  const file = JSON.parse(readFileSync(join(home, "accounts.json"), "utf8"));
  expect(file).toMatchObject({ accounts: [{ name: "home", token: LOGIN }], auto: null, held: null });
  expect(talos("ok", "accounts", "add", "work", "--from-stdin").exitCode).toBe(0);
  // One with no usage known gets a small check when listed, once.
  expect(talos("fail", "accounts", "add", "play", "--from-stdin").exitCode).toBe(0);
  const checksBeforePlay = checksRun();
  expect(talos("ok", "accounts").stdout).toMatch(/^play\s+40%/m);
  expect(checksRun()).toBe(checksBeforePlay + 1);
  expect(talos("ok", "accounts", "remove", "play").exitCode).toBe(0);

  // The list shows the usage read when each was added, with no check of its own.
  const checksBeforeList = checksRun();
  const listed = JSON.parse(talos("ok", "accounts", "--json").stdout);
  expect(checksRun()).toBe(checksBeforeList);
  expect(listed).toMatchObject({ current: "home", reason: "pinned", rules: null, sessions: [] });
  expect(listed.accounts.map((account: { name: string }) => account.name)).toEqual(["home", "work"]);
  expect(listed.accounts[0].limits).toContainEqual(expect.objectContaining({ name: "five-hour", percent: 40 }));
  expect(listed.accounts[0].readAtMs).toBeNumber();

  expect(talos("ok", "accounts", "auto", "on", "--weekly", "150").exitCode).toBe(2);
  expect(talos("ok", "accounts", "auto", "on", "--five-hour", "95").stdout).toBe("switching on: home, work; moves at weekly 99%, five-hour 95%; moves back\n");
  expect(talos("ok", "accounts", "use", "play").stderr).toContain("there's no account play");
  expect(talos("ok", "accounts", "use", "work").stdout).toBe("every session runs on work until talos accounts resume\n");
  expect(JSON.parse(talos("ok", "accounts", "--json").stdout)).toMatchObject({ current: "work", reason: "held" });
  expect(talos("ok", "accounts", "resume").stdout).toBe("no longer held on work\n");

  expect(talos("ok", "accounts", "remove", "work").stdout).toBe("removed work\n");
  expect(JSON.parse(readFileSync(join(home, "accounts.json"), "utf8"))).toMatchObject({ auto: { order: ["home"] }, held: null });
  expect(talos("ok", "accounts", "auto", "off").exitCode).toBe(0);
  expect(statSync(join(home, "accounts.json")).mode & 0o777).toBe(0o600);
}, 30_000);

// The running talos's check, once: the session on no account restarts on the
// current one, with its login only in the env, and nothing logged holds it.
// A move the runner then couldn't make is put back, with a notice.
test("the watcher restarts a session on no account onto the current one", () => {
  expect(talos("ok", "accounts", "add", "home", "--from-stdin").exitCode).toBe(0);
  const watcher = join(root, "watch.ts");
  writeFileSync(
    watcher,
    `
    import { watchAccounts } from ${JSON.stringify(join(src, "accounts/watcher.ts"))};
    const restarts = [];
    const runClaudeCode = async () => [JSON.stringify({ type: "rate_limit_event", rate_limit_info: { unifiedWindows: { five_hour: { utilization: 0.01 }, seven_day: { utilization: 0.02 } } } })];
    const sessions = {
      isRunning: async () => true,
      sessions: async () => [{ sessionId: "s1", name: "website" }],
      restart: async (sessionId, { env }) => (restarts.push({ sessionId, env }), { ok: true }),
    };
    const log = { event: console.log, detail: console.log, warn: console.log };
    const watcher = watchAccounts({ sessions, log, runClaudeCode, tellPage: (notice) => console.log("page: " + notice), onChange: (shown, byId) => {
      console.log(JSON.stringify({ restarts: restarts.map(({ sessionId, env }) => ({ sessionId, isHome: env.CLAUDE_CODE_OAUTH_TOKEN === ${JSON.stringify(LOGIN)} })), byId, current: shown.current }));
      // The runner then couldn't start it on home, so it's still on the machine's own login.
      void watcher.noteRestartFailed("s1", "website", "its new Claude Code exited as it started").then(() => process.exit(0));
    } });
  `,
  );
  const ran = Bun.spawnSync([process.execPath, watcher], { env: { ...process.env, TALOS_HOME: home } });
  const output = ran.stdout.toString();
  expect(output).not.toContain(LOGIN);
  expect(output).toContain("talos: website restarts on home after its turn");
  expect(output).toContain("page: Accounts: sessions now run on home; 1 session(s) restart on it between turns");
  expect(JSON.parse(output.split("\n").find((line) => line.startsWith("{"))!)).toEqual({ restarts: [{ sessionId: "s1", isHome: true }], byId: { s1: "home" }, current: "home" });
  expect(output).toContain("talos: couldn't move website to home; kept the machine's own login (its new Claude Code exited as it started)");
  expect(output).toContain("page: Accounts: couldn't move website to home; kept the machine's own login");
  expect(JSON.parse(readFileSync(join(home, "session-accounts.json"), "utf8"))).toEqual({});
  expect(statSync(join(home, "session-accounts.json")).mode & 0o777).toBe(0o600);
  expect(readFileSync(join(home, "account-state.json"), "utf8")).not.toContain(LOGIN);
}, 30_000);

// A session started while the watcher reads the runner's list (so isn't in
// it yet) keeps its account: the start waits for the watcher.
test("a session recorded during the watcher's check isn't dropped as ended", () => {
  const racer = join(root, "race.ts");
  writeFileSync(
    racer,
    `
    import { keepSessionAccounts, loadSessionAccounts, startOnRecordedAccount } from ${JSON.stringify(join(src, "accounts/store.ts"))};
    let started = Promise.resolve();
    const checked = keepSessionAccounts(async () => {
      started = startOnRecordedAccount("new-session", "home", async () => {});
      await Bun.sleep(200);
      return [];
    });
    await checked;
    await started;
    console.log(JSON.stringify(await loadSessionAccounts()));
  `,
  );
  const ran = Bun.spawnSync([process.execPath, racer], { env: { ...process.env, TALOS_HOME: home } });
  expect(JSON.parse(ran.stdout.toString())).toEqual({ "new-session": "home" });
});
