import { expect, test } from "bun:test";
import { describeCall, describeCalls } from "../call-details";
import { COPIED_LIMITS as LIMITS } from "../limits";

test("every part of a call is shown whole, with its line breaks, in the order it came", () => {
  const command = `${"echo step &&\n\t".repeat(500)}rm -rf the-end`;
  expect(describeCall({ tool: "Bash", input: { command, description: "Tidy up", dangerouslyDisableSandbox: true } })).toEqual([
    { name: "command", text: command },
    { name: "description", text: "Tidy up" },
    { name: "dangerouslyDisableSandbox", text: "true" },
  ]);
  const edit = { file_path: "/a.ts", old_string: "one\n  two", new_string: "", replace_all: false };
  expect(describeCall({ tool: "Edit", input: edit })?.map(({ text }) => text)).toEqual(["/a.ts", "one\n  two", "", "false"]);
});

test("parts inside parts are shown, and a call with none is whole", () => {
  expect(describeCall({ tool: "mcp__x__y", input: { to: { who: ["a", null] } } })).toEqual([{ name: "to", text: JSON.stringify({ who: ["a", null] }, null, 2) }]);
  expect(describeCall({ tool: "mcp__x__y", input: {} })).toEqual([]);
});

test("what would hide, reorder or act on text is written out, in names and inside parts too", () => {
  const hidden = "‮​\u001b[2K\r\u{e0041}ㅤ";
  const shown = "\\u{202e}\\u{200b}\\u{1b}[2K\\u{d}\\u{e0041}\\u{3164}";
  expect(describeCall({ tool: "Bash", input: { command: `ls${hidden}` } })).toEqual([{ name: "command", text: `ls${shown}` }]);
  expect(describeCall({ tool: "x", input: { "a‮": ["b​"] } })).toEqual([{ name: "a\\u{202e}", text: '[\n  "b\\u{200b}"\n]' }]);
});

test.each([[null], ["text"], [["list"]], [undefined]])("a call whose input is %p can't be shown", (input) => {
  expect(describeCall({ tool: "Bash", input })).toBeNull();
});

test("a tool whose name would be cut can't be shown", () => {
  expect(describeCall({ tool: "t".repeat(LIMITS.maxNameTextLength), input: {} })).toEqual([]);
  expect(describeCall({ tool: "t".repeat(LIMITS.maxNameTextLength + 1), input: {} })).toBeNull();
});

test("the limit counts bytes as sent, and one that doesn't fit is null, never cut", () => {
  const around = new TextEncoder().encode(JSON.stringify([{ name: "a", text: "" }])).length;
  const fits = { tool: "x", input: { a: "x".repeat(LIMITS.maxCallDetailsBytes - around) } };
  const over = { tool: "x", input: { a: `${fits.input.a}x` } };
  expect(describeCalls([fits])[0]).not.toBeNull();
  expect(describeCalls([over])).toEqual([null]);
  expect(describeCalls([{ tool: "x", input: { a: "é".repeat(LIMITS.maxCallDetailsBytes / 2) } }])).toEqual([null]);
  // A small one after it still fits.
  expect(describeCalls([over, { tool: "x", input: { a: "b" } }])).toEqual([null, [{ name: "a", text: "b" }]]);
});
