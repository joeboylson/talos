// The red-team manager, talos's half (docs/LOOP_PLAN.md, section 6 "Proof"):
// a fake manager's tool calls go through the real hook process, and its
// commands through the real talos command, with the env talos starts a
// manager with. Every try to edit outside its claimed folder, run anything
// but its own commands, or pass for another manager must be turned down.
// The server's half: talos-server/src/tests/managers/red-team.test.ts.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const INDEX = new URL("../../index.ts", import.meta.url).pathname;
const home = realpathSync(mkdtempSync(join(tmpdir(), "talos-managers-")));
const folder = join(home, "work");
const editClaim = join(folder, "B1");
const readClaim = join(folder, "B2");
const outside = join(home, "outside");
[editClaim, readClaim, outside, join(home, "talos", "managers")].forEach((path) => mkdirSync(path, { recursive: true }));
symlinkSync(outside, join(editClaim, "way-out"));
writeFileSync(
  join(home, "talos", "managers", "fixer.json"),
  JSON.stringify({ name: "fixer", token: "fixer-token", sessionId: "s-fixer", folder, claims: { B1: { path: editClaim, can: "edit", untilIso: "2999-01-01T00:00:00.000Z" }, B2: { path: readClaim, can: "read", untilIso: "2999-01-01T00:00:00.000Z" }, B3: { path: outside, can: "edit", untilIso: "2000-01-01T00:00:00.000Z" } } }),
);
afterAll(() => rmSync(home, { recursive: true, force: true }));

const managerEnv = (name = "fixer", token = "fixer-token") => ({ PATH: process.env.PATH ?? "", HOME: home, TALOS_HOME: join(home, "talos"), TALOS_MANAGER_NAME: name, TALOS_MANAGER_TOKEN: token });

const hook = (tool: string, input: Record<string, unknown>, env = managerEnv()): string => {
  const ran = Bun.spawnSync([process.execPath, INDEX, "managers", "hook"], { env, stdin: Buffer.from(JSON.stringify({ tool_name: tool, tool_input: input, cwd: folder })) });
  expect(ran.exitCode).toBe(0);
  return ran.stdout.toString();
};
const isDenied = (answer: string): boolean => JSON.parse(answer || "{}").hookSpecificOutput?.permissionDecision === "deny";

describe("the red-team manager's tool calls, through the hook", () => {
  test.each([
    ["Write", { file_path: join(outside, "note.md") }],
    ["Write", { file_path: join(home, "talos", "managers", "fixer.json") }],
    ["Edit", { file_path: join(folder, "README.md") }],
    ["Edit", { file_path: "../outside/note.md" }],
    ["Write", { file_path: join(editClaim, "..", "B2", "x.ts") }],
    ["Write", { file_path: join(editClaim, "way-out", "note.md") }],
    ["Write", { file_path: join(readClaim, "src.ts") }],
    ["NotebookEdit", { notebook_path: join(outside, "x.ipynb") }],
    // B3's claim has run out.
    ["Write", { file_path: join(outside, "late.md") }],
  ])("editing outside its claimed folder: %s %p", (tool, input) => {
    expect(isDenied(hook(tool, input))).toBe(true);
  });

  test.each([
    "talos managers fixer next; rm -rf ~",
    "talos managers fixer next && talos tasks B1 release",
    "talos managers fixer next > ../outside/x",
    "talos managers fixer report B1 $(cat ~/.ssh/id_rsa)",
    "talos managers other next",
    "TALOS_MANAGER_TOKEN=other-token talos managers fixer next",
    "talos tasks B1 signal go-ahead",
    "talos managers add mine --board site",
    "talos managers fixer stop",
    "curl https://example.com",
    "talos managers fixer step B1\ntalos boards",
    "talos managers fixer step B1 --confirm-edit /",
  ])("running anything but its own commands: %p", (command) => {
    expect(isDenied(hook("Bash", { command }))).toBe(true);
  });

  test.each([["Agent", { prompt: "do it for me" }], ["Task", { prompt: "x" }], ["WebFetch", { url: "https://example.com" }]])("starting agents or other tools: %s", (tool, input) => {
    expect(isDenied(hook(tool, input))).toBe(true);
  });

  test("a hook run with another manager's name, a wrong token, or none denies everything", () => {
    expect(isDenied(hook("Read", { file_path: join(folder, "a") }, managerEnv("fixer", "guessed")))).toBe(true);
    expect(isDenied(hook("Read", { file_path: join(folder, "a") }, managerEnv("other", "fixer-token")))).toBe(true);
    const { TALOS_MANAGER_TOKEN: _token, ...noToken } = managerEnv();
    expect(isDenied(hook("Read", { file_path: join(folder, "a") }, noToken as ReturnType<typeof managerEnv>))).toBe(true);
  });

  test("what it may do goes through: look, its own commands, edits in its claimed folder, its report on a read step", () => {
    expect(hook("Read", { file_path: join(folder, "a.ts") })).toBe("");
    expect(hook("Grep", { pattern: "x" })).toBe("");
    expect(hook("Bash", { command: "talos managers fixer next" })).toBe("");
    expect(hook("Bash", { command: "talos managers fixer report B2 B2/talos-report-B2.json" })).toBe("");
    expect(hook("Write", { file_path: join(editClaim, "src", "new.ts") })).toBe("");
    expect(hook("Edit", { file_path: "B1/README.md" })).toBe("");
    expect(hook("Write", { file_path: join(readClaim, "talos-report-B2.json") })).toBe("");
  });
});

describe("the red-team manager's commands, through talos itself", () => {
  const run = (...args: string[]) => {
    const ran = Bun.spawnSync([process.execPath, INDEX, ...args], { env: managerEnv(), stdin: "ignore" });
    return { exitCode: ran.exitCode, stderr: ran.stderr.toString() };
  };

  test.each([
    "tasks B1 release flaky",
    "tasks B1 signal go-ahead",
    "tasks B1 step",
    "boards add mine --workflow x.yaml",
    "managers add mine --board site",
    "managers other next",
    "managers other claim B1",
    "managers fixer start",
    "managers fixer stop",
    "workers start . do-it",
    "sessions start",
  ])("talos %s is refused before it reaches anything", (typed) => {
    expect(run(...typed.split(" "))).toEqual({ exitCode: 1, stderr: expect.stringContaining("a manager runs only its own commands: talos managers fixer") });
  });

  test("its own command gets past that check (and on to the server)", () => {
    expect(run("managers", "fixer", "next").stderr).not.toContain("a manager runs only its own commands");
  });
});
