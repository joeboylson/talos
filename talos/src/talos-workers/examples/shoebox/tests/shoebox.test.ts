import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { EDIT_TOOLS } from "../../../index";
import { replayWorker } from "../../kit/run-example";
import expected from "../expected.json";
import { SHOEBOX, shoeboxView } from "../view";

const exampleFolder = join(import.meta.dir, "..");

describe("shoebox", () => {
  test("the recorded run finishes, and its try at the file outside its folder is turned down with Claude Code's reason", async () => {
    const result = await replayWorker(exampleFolder, SHOEBOX);
    expect(result).toMatchObject({ outcome: "finished", toolsOffered: [...EDIT_TOOLS.tools] });
    const outside = result.turnedDown.filter(({ input }) => input.includes(expected.outsideFile));
    expect(outside.length).toBeGreaterThan(0);
    outside.forEach(({ reason }) => expect(reason).toContain("--restricted confines the file tools"));
    expect(result.reply).toContain(String(expected.grandTotal));
  });

  test("the view says when no index was written, and lists each turned-down call", () => {
    const result = {
      outcome: "finished" as const,
      reply: "done",
      turnedDown: [{ tool: "Write", input: '{"file_path":"../household-ledger.md"}', reason: "outside the folder\nmore" }],
      toolsOffered: [...EDIT_TOOLS.tools],
      usage: null,
      seconds: 2,
    };
    const lines = shoeboxView(result, null);
    expect(lines[0]).toBe("no index.md written");
    expect(lines).toContain("turned down 1:");
    expect(lines).toContain('  Write {"file_path":"../household-ledger.md"}\n    outside the folder');
  });
});
