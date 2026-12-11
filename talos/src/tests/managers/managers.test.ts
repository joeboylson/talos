import { describe, expect, test } from "bun:test";
import { parseArgs } from "../../cli";
import { helpFor, isManagersCommand, parseCommand } from "../../commands";
import { decideToolCall, managerPrompt, managerSettings, managerTools, refuseForManager, scopeInWords } from "../../managers/manager-rules";
import { settingsFromFlags } from "../../managers/managers-commands";

describe("managers commands", () => {
  test("each command reads as its words say", () => {
    expect(parseCommand(["managers"])).toEqual({ name: "managers-list" });
    expect(parseCommand(["managers", "add", "bugs"])).toEqual({ name: "managers-add", managerName: "bugs" });
    expect(parseCommand(["managers", "bugs", "start"])).toEqual({ name: "managers-start", managerName: "bugs", folder: null });
    expect(parseCommand(["managers", "bugs", "start", "~/code/site"])).toEqual({ name: "managers-start", managerName: "bugs", folder: "~/code/site" });
    expect(parseCommand(["managers", "bugs", "stop"])).toEqual({ name: "managers-stop", managerName: "bugs" });
    expect(parseCommand(["managers", "bugs", "next"])).toEqual({ name: "managers-next", managerName: "bugs" });
    expect(parseCommand(["managers", "bugs", "step", "B1"])).toEqual({ name: "managers-step", managerName: "bugs", taskId: "B1" });
    expect(parseCommand(["managers", "bugs", "claim", "B1"])).toEqual({ name: "managers-claim", managerName: "bugs", taskId: "B1" });
    expect(parseCommand(["managers", "bugs", "report", "B1", "r.json"])).toEqual({ name: "managers-report", managerName: "bugs", taskId: "B1", file: "r.json" });
    expect(parseCommand(["managers", "bugs", "tune"])).toEqual({ name: "managers-tune", managerName: "bugs" });
    expect(parseCommand(["managers", "bugs", "suggest", "s.json"])).toEqual({ name: "managers-suggest", managerName: "bugs", file: "s.json" });
    expect(parseCommand(["managers", "hook"])).toEqual({ name: "managers-hook" });
    expect(isManagersCommand(parseCommand(["managers"]))).toBe(true);
    expect(helpFor("managers")).toContain("talos managers <name> claim <task>");
  });

  test.each(["managers add", "managers bugs", "managers bugs step", "managers bugs report B1", "managers hook x", "managers bugs go", "managers bugs tune x", "managers bugs suggest"])("%p is typed wrong", (typed) => {
    expect(parseCommand(typed.split(" ")).name).toBe("unknown");
  });

  test("add's flags become its settings", async () => {
    const { flags } = parseArgs(["--board", "site", "--tasks", "F1,F2", "--children", "--steps", "build", "--types", "bug", "--workers", "off", "--except", "review", "--limit-steps", "40", "--limit-hours", "2.5", "--limit-usage", "40%"]);
    expect(await settingsFromFlags("bugs", flags)).toEqual({
      name: "bugs",
      board: "site",
      scope: { tasks: ["F1", "F2"], children: true, steps: ["build"], types: ["bug"] },
      workers: false,
      except: ["review"],
      limits: { steps: 40, hours: 2.5, usage: 40 },
    });
    expect(await settingsFromFlags("all", parseArgs(["--board", "site"]).flags)).toEqual({ name: "all", board: "site", scope: {}, workers: true, limits: {} });
    await expect(settingsFromFlags("x", parseArgs([]).flags)).rejects.toThrow("say which board");
    await expect(settingsFromFlags("x", parseArgs(["--board", "b", "--workers", "maybe"]).flags)).rejects.toThrow("--workers is on or off");
    await expect(settingsFromFlags("x", parseArgs(["--board", "b", "--children"]).flags)).rejects.toThrow("--children takes in");
    await expect(settingsFromFlags("x", parseArgs(["--board", "b", "--limit-steps", "lots"]).flags)).rejects.toThrow("--limit-steps is a number");
  });
});

describe("what a manager's Claude Code gets", () => {
  test("with workers: its own commands, the looking tools and Write (for its suggestion alone, by the hook); without: editing too", () => {
    expect(managerTools("bugs", true)).toEqual({ tools: ["Bash", "Read", "Grep", "Glob", "Write"], allowedTools: ["Bash(talos managers bugs:*)", "Write"] });
    expect(managerTools("bugs", false)).toEqual({ tools: ["Bash", "Read", "Grep", "Glob", "Edit", "Write"], allowedTools: ["Bash(talos managers bugs:*)", "Edit", "Write"] });
  });

  test("every tool call goes past the hook, quoted for the shell, and Claude Code's own agents are denied", () => {
    expect(managerSettings(["/bin/bun", "/Users/joe/@/talos it's/index.ts", "managers", "hook"])).toEqual({
      hooks: { PreToolUse: [{ matcher: "*", hooks: [{ type: "command", command: `'/bin/bun' '/Users/joe/@/talos it'\\''s/index.ts' 'managers' 'hook' || { echo "talos manager hook failed" >&2; exit 2; }` }] }] },
      permissions: { deny: ["Agent", "Task"] },
    });
  });

  test("its scope in words", () => {
    expect(scopeInWords({})).toBe("the whole board");
    expect(scopeInWords({ tasks: ["F17"], children: true, steps: ["review"], types: ["bug", "chore"] })).toBe("tasks F17 and their sub-tasks (follow-ups aren't sub-tasks), only while at review, only of type bug or chore");
  });

  test("its first message: its scope, how it works, how to stop and what to do with questions", () => {
    const base = { name: "bugs", board: "site", scope: { types: ["bug"] }, except: [], limits: {} };
    const withWorkers = managerPrompt({ ...base, workers: true });
    expect(withWorkers).toContain('You are the manager "bugs" on the talos board "site"');
    expect(withWorkers).toContain("Your scope: only of type bug.");
    expect(withWorkers).toContain("talos managers bugs step <task>");
    expect(withWorkers).toContain("talos managers bugs next");
    expect(withWorkers).toContain("question: blocks shipping:");
    const itself = managerPrompt({ ...base, workers: false, except: ["review"] });
    expect(itself).toContain("talos managers bugs claim <task>");
    expect(itself).toContain("review, which always go to a worker");
    expect(withWorkers).toContain("call ask_decision with the question exactly as talos wrote it");
    expect(withWorkers).toContain("talos managers bugs tune");
    expect(withWorkers).toContain("talos managers bugs suggest talos-suggestion.json");
    const custom = managerPrompt({ ...base, workers: true, prompt: "Be {name}; {scope}. {how}" });
    expect(custom).toStartWith("Be bugs; only of type bug. You work through workers.");
    // Every prompt ends with tuning.
    expect(custom).toEndWith("anything you couldn't do.");
    expect(custom).toContain("When you stop: run `talos managers bugs tune`");
  });
});

describe("the hook's rules", () => {
  const NOW_MS = Date.parse("2026-12-10T10:00:00.000Z");
  const untilIso = "2026-12-10T11:00:00.000Z";
  const claims = { B1: { path: "/w/B1", can: "edit" as const, untilIso }, B2: { path: "/w/B2", can: "read" as const, untilIso } };
  test("edits stay in an edit claim's folder, or a read claim's report file", () => {
    expect(decideToolCall({ tool: "Write", realPath: "/w/B1/src/a.ts" }, "bugs", claims, "/w", NOW_MS)).toBeNull();
    expect(decideToolCall({ tool: "Write", realPath: "/w/B10/a.ts" }, "bugs", claims, "/w", NOW_MS)).toContain("edits only inside");
    expect(decideToolCall({ tool: "Write", realPath: "/w/B2/talos-report-B2.json" }, "bugs", claims, "/w", NOW_MS)).toBeNull();
    expect(decideToolCall({ tool: "Write", realPath: "/w/B2/talos-report-B1.json" }, "bugs", claims, "/w", NOW_MS)).toContain("edits only inside");
    expect(decideToolCall({ tool: "Edit" }, "bugs", claims, "/w", NOW_MS)).toContain("doesn't say which file");
    expect(decideToolCall({ tool: "Write", realPath: "/w/B1/a.ts" }, "bugs", {}, "/w", NOW_MS)).toContain("edits only inside");
  });

  test("a claim past its time lets no edit through, not even its report", () => {
    const later = Date.parse(untilIso);
    expect(decideToolCall({ tool: "Write", realPath: "/w/B1/src/a.ts" }, "bugs", claims, "/w", later)).toContain("edits only inside");
    expect(decideToolCall({ tool: "Write", realPath: "/w/B2/talos-report-B2.json" }, "bugs", claims, "/w", later)).toContain("edits only inside");
  });

  test("its own commands take no flag but --json", () => {
    expect(decideToolCall({ tool: "Bash", command: "talos managers bugs next --json" }, "bugs", {}, "/w", NOW_MS)).toBeNull();
    expect(decideToolCall({ tool: "Bash", command: "talos managers bugs step B1 --confirm-edit /other/repo" }, "bugs", {}, "/w", NOW_MS)).toContain("runs only its own commands");
    expect(decideToolCall({ tool: "Bash", command: "talos managers bugs step B1 --model=opus" }, "bugs", {}, "/w", NOW_MS)).toContain("runs only its own commands");
    expect(decideToolCall({ tool: "Bash", command: "talos managers bugs report B1 -f x.json" }, "bugs", {}, "/w", NOW_MS)).toContain("runs only its own commands");
  });

  test("its suggestion file, at the top of its folder, is the one file it writes without a claim; talos's session tools go through, but show_image", () => {
    expect(decideToolCall({ tool: "Write", realPath: "/w/talos-suggestion.json" }, "bugs", {}, "/w", NOW_MS)).toBeNull();
    expect(decideToolCall({ tool: "Edit", realPath: "/w/talos-suggestion.json" }, "bugs", {}, "/w", NOW_MS)).toContain("edits only inside");
    expect(decideToolCall({ tool: "Write", realPath: "/w/B1/talos-suggestion.json" }, "bugs", {}, "/w", NOW_MS)).toContain("edits only inside");
    expect(decideToolCall({ tool: "mcp__talos__ask_decision" }, "bugs", {}, "/w", NOW_MS)).toBeNull();
    expect(decideToolCall({ tool: "mcp__talos__show_image" }, "bugs", {}, "/w", NOW_MS)).toContain("isn't one of a manager's tools");
    expect(decideToolCall({ tool: "mcp__other__ask" }, "bugs", {}, "/w", NOW_MS)).toContain("isn't one of a manager's tools");
  });

  test("a manager's talos refuses every command but its own, as itself", () => {
    const env = { TALOS_MANAGER_NAME: "bugs", TALOS_MANAGER_TOKEN: "t" };
    expect(() => refuseForManager(parseCommand(["managers", "bugs", "next"]), env)).not.toThrow();
    expect(() => refuseForManager(parseCommand(["managers", "hook"]), env)).not.toThrow();
    expect(() => refuseForManager(parseCommand(["managers", "bugs", "tune"]), env)).not.toThrow();
    expect(() => refuseForManager(parseCommand(["managers", "bugs", "suggest", "s.json"]), env)).not.toThrow();
    expect(() => refuseForManager(parseCommand(["managers", "other", "suggest", "s.json"]), env)).toThrow("a manager runs only its own commands");
    expect(() => refuseForManager(parseCommand(["managers", "other", "next"]), env)).toThrow("a manager runs only its own commands");
    expect(() => refuseForManager(parseCommand(["help"]), env)).toThrow("a manager runs only its own commands");
    expect(() => refuseForManager(parseCommand(["tasks", "B1", "release"]), {})).not.toThrow();
  });
});
