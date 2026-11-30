import { describe, expect, test } from "bun:test";
import type { HandoffSettings } from "talos-shared";
import { parseArgs } from "../../cli";
import { parseCommand } from "../../commands";
import { changeFromFlags, describeHandoffSettings, runHandoffSettings } from "../../handoff-commands";

const SETTINGS: HandoffSettings = { isAuto: true, warnPercent: 60, autoPercent: 80, timing: "after-task" };

test("the commands are read, flags and all", () => {
  expect(parseCommand(["sessions", "web", "handoff"])).toEqual({ name: "sessions-handoff", sessionName: "web" });
  expect(parseCommand(["sessions", "web", "handoff", "now"]).name).toBe("unknown");
  const { words, flags } = parseArgs(["handoff", "--auto", "off", "--warn", "40", "--at", "70", "--timing", "mid-task"]);
  expect(parseCommand(words)).toEqual({ name: "sessions-handoff-settings" });
  expect(changeFromFlags(flags)).toEqual({ isAuto: false, warnPercent: 40, autoPercent: 70, timing: "mid-task" });
  expect(changeFromFlags({})).toEqual({});
});

test.each([[{ auto: "yes" }], [{ warn: "4x" }], [{ at: "7.5" }], [{ timing: "now" }]])("%p is a usage error", (flags) => {
  expect(() => changeFromFlags(flags)).toThrow(/--(auto|warn|timing)/);
});

describe("talos handoff", () => {
  const run = async (args: string[]) => {
    const saved: HandoffSettings[] = [];
    const sessions = {
      ensureRunning: async () => {},
      handoffSettings: async () => SETTINGS,
      setHandoffSettings: async (settings: HandoffSettings) => (saved.push(settings), { ok: true as const }),
    };
    await runHandoffSettings(sessions as unknown as Parameters<typeof runHandoffSettings>[0], parseArgs(["handoff", ...args]).flags);
    return saved;
  };
  test("with nothing to change, nothing is saved; a change keeps the rest", async () => {
    expect(await run([])).toEqual([]);
    expect(await run(["--timing", "mid-task"])).toEqual([{ ...SETTINGS, timing: "mid-task" }]);
  });
  test("a limit that isn't allowed is turned down, and nothing is saved", async () => {
    await expect(run(["--warn", "90"])).rejects.toThrow("--warn takes 1 to 95 and --at 20 to 95");
    await expect(run(["--at", "10"])).rejects.toThrow("whole numbers");
  });
  test("the settings read as a line", () => {
    expect(describeHandoffSettings(SETTINGS)).toBe("warn at 60%, hand off at 80%, after-task");
    expect(describeHandoffSettings({ ...SETTINGS, isAuto: false })).toBe("warn at 60%, hand off only when asked");
  });
});
