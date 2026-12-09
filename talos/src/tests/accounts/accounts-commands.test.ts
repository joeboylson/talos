import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The accounts commands as a script runs them, each in a process of its own
// with a scratch TALOS_HOME, a fake Anthropic and the login piped in. No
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
  // The fake Anthropic: answers usage for any login, or refuses it.
  const fetch = async (_url, init) => {
    if (answer === "refuse") return new Response("no", { status: 401 });
    if (answer === "fail") throw new Error("fetch failed for " + init.headers.Authorization);
    return Response.json({ five_hour: { utilization: 40, resets_at: new Date(Date.now() + 3_600_000).toISOString() }, seven_day: { utilization: 10, resets_at: null } });
  };
  const { words, flags } = parseArgs(argv);
  await runAccountsCommand(parseCommand(words), flags, { fetch, readStdin: async () => stdinText }).catch((error) => {
    const { text, exitCode } = describeError(error, false);
    console.error(text);
    process.exit(exitCode);
  });
`,
);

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
  const failed = talos("fail", "accounts", "add", "home", "--from-stdin");
  expect(failed.stderr).toContain("couldn't check that login (fetch failed for Bearer [login])");
  expect(() => statSync(join(home, "accounts.json"))).toThrow();

  const added = talos("ok", "accounts", "add", "home", "--from-stdin");
  expect(added).toMatchObject({ exitCode: 0, stdout: "saved home: five-hour 40% (resets in 1h), weekly 10%\n" });
  expect(statSync(join(home, "accounts.json")).mode & 0o777).toBe(0o600);
  const file = JSON.parse(readFileSync(join(home, "accounts.json"), "utf8"));
  expect(file).toMatchObject({ accounts: [{ name: "home", token: LOGIN }], auto: null, held: null });
  expect(talos("ok", "accounts", "add", "work", "--from-stdin").exitCode).toBe(0);

  const listed = JSON.parse(talos("ok", "accounts", "--json").stdout);
  expect(listed).toMatchObject({ current: "home", reason: "pinned", rules: null, sessions: [] });
  expect(listed.accounts.map((account: { name: string }) => account.name)).toEqual(["home", "work"]);
  expect(listed.accounts[0].limits).toContainEqual(expect.objectContaining({ name: "five-hour", percent: 40 }));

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
test("the watcher restarts a session on no account onto the current one", () => {
  expect(talos("ok", "accounts", "add", "home", "--from-stdin").exitCode).toBe(0);
  const watcher = join(root, "watch.ts");
  writeFileSync(
    watcher,
    `
    import { watchAccounts } from ${JSON.stringify(join(src, "accounts/watcher.ts"))};
    const restarts = [];
    const fetch = async () => Response.json({ five_hour: { utilization: 1, resets_at: null }, seven_day: { utilization: 2, resets_at: null } });
    const sessions = {
      isRunning: async () => true,
      sessions: async () => [{ sessionId: "s1", name: "website" }],
      restart: async (sessionId, { env }) => (restarts.push({ sessionId, env }), { ok: true }),
    };
    const log = { event: console.log, detail: console.log, warn: console.log };
    watchAccounts({ sessions, log, fetch, tellPage: (notice) => console.log("page: " + notice), onChange: (shown, byId) => {
      console.log(JSON.stringify({ restarts: restarts.map(({ sessionId, env }) => ({ sessionId, isHome: env.CLAUDE_CODE_OAUTH_TOKEN === ${JSON.stringify(LOGIN)} })), byId, current: shown.current }));
      process.exit(0);
    } });
  `,
  );
  const ran = Bun.spawnSync([process.execPath, watcher], { env: { ...process.env, TALOS_HOME: home } });
  const output = ran.stdout.toString();
  expect(output).not.toContain(LOGIN);
  expect(output).toContain("talos: website restarts on home after its turn");
  expect(output).toContain("page: Accounts: sessions now run on home; 1 session(s) restart on it between turns");
  expect(JSON.parse(output.trim().split("\n").at(-1)!)).toEqual({ restarts: [{ sessionId: "s1", isHome: true }], byId: { s1: "home" }, current: "home" });
  expect(statSync(join(home, "session-accounts.json")).mode & 0o777).toBe(0o600);
  expect(readFileSync(join(home, "account-state.json"), "utf8")).not.toContain(LOGIN);
}, 30_000);
