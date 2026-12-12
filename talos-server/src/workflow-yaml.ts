// A workflow written as YAML, read into talos-board's workflow. Bun's YAML
// reader keeps the last of a repeated key without a word, so repeated keys are
// found here first and handed to readWorkflow, which refuses them.
import { BOARD_LIMITS } from "talos-shared";
import { readWorkflow, type Workflow } from "./talos-board";

// "  key: value", "- key: value", or a quoted key. A bare key ends on a
// non-space, so it never shares spaces with the `\s*` before the colon (that
// made a long line of spaces take quadratic time).
const KEY_LINE = /^(\s*)(-\s+)?("(?:[^"\\]|\\.)*"|'[^']*'|[^\s#'"\-[{](?:[^:#]*[^\s:#])?)\s*:(?:\s+(.*))?$/;
// Aliases (`*name`) repeat what an anchor holds, so a small workflow can read
// as a huge one. What it reads as may be at most twice what its text could hold.
const MAX_READ_SIZE = 2 * BOARD_LIMITS.maxWorkflowBytes;
const BLOCK_SCALAR = /^[|>][-+0-9]*\s*(#.*)?$/;

// A map's keys so far, at one indent, under `path`.
type Level = { indent: number; path: string[]; keys: string[] };
type Scan = { levels: Level[]; blockIndent: number | null; repeated: string[] };

const unquote = (key: string): string => (/^["']/.test(key) ? key.slice(1, -1) : key.trim());

const scanLine = (scan: Scan, rawLine: string): Scan => {
  const line = rawLine.replace(/\t/g, "  ");
  const indent = line.length - line.trimStart().length;
  const isBlank = line.trim() === "" || line.trim().startsWith("#");
  if (isBlank) return scan;
  // Lines inside a block scalar (`key: |`) are text, not keys.
  if (scan.blockIndent !== null && indent > scan.blockIndent) return scan;
  const match = KEY_LINE.exec(line);
  if (!match) return { ...scan, blockIndent: null };
  const isListItem = match[2] !== undefined;
  const keyIndent = indent + (match[2]?.length ?? 0);
  // A list item starts a new map, so its keys aren't compared with the last item's.
  const kept = scan.levels.filter((level) => level.indent < keyIndent || (level.indent === keyIndent && !isListItem));
  const top = kept.at(-1);
  const parentPath = top === undefined ? [] : [...top.path, ...(top.keys.length > 0 ? [top.keys.at(-1)!] : [])];
  const current: Level = top !== undefined && top.indent === keyIndent ? top : { indent: keyIndent, path: parentPath, keys: [] };
  const key = unquote(match[3]!);
  const isRepeat = current.keys.includes(key);
  const updated: Level = { ...current, keys: [...current.keys.filter((each) => each !== key), key] };
  const levels = current === top ? [...kept.slice(0, -1), updated] : [...kept, updated];
  return {
    levels,
    blockIndent: BLOCK_SCALAR.test((match[4] ?? "").trim()) ? keyIndent : null,
    repeated: isRepeat ? [...scan.repeated, [...current.path, key].join(": ")] : scan.repeated,
  };
};

// Each key a block-style map repeats, named by its path ("steps: build: next").
// shortcut: reads block maps and lists only; a repeat inside a flow map
// ({a: 1, a: 2}) isn't found. Use a full YAML parser if workflows start using them.
export const findRepeatedKeys = (text: string): string[] =>
  text.split("\n").reduce<Scan>(scanLine, { levels: [], blockIndent: null, repeated: [] }).repeated;

// Budget left after the value's text, keys and items; it stops once it runs out,
// so an expanded alias bomb is never walked in full.
const sizeLeft = (value: unknown, left: number): number => {
  if (left < 0) return left;
  if (typeof value === "string") return left - value.length;
  if (Array.isArray(value)) return value.reduce((rest: number, item) => sizeLeft(item, rest), left - 1);
  if (typeof value === "object" && value !== null) return Object.entries(value).reduce((rest: number, [key, item]) => sizeLeft(item, rest - key.length), left - 1);
  return left - 1;
};

export const readWorkflowYaml = (text: string): Workflow | { problems: string[] } => {
  const parsed = ((): { value: unknown } | { problem: string } => {
    try {
      return { value: Bun.YAML.parse(text) };
    } catch (error) {
      return { problem: `the workflow isn't YAML: ${error instanceof Error ? error.message : String(error)}` };
    }
  })();
  if ("problem" in parsed) return { problems: [parsed.problem] };
  if (sizeLeft(parsed.value, MAX_READ_SIZE) < 0) return { problems: [`the workflow reads as more than ${MAX_READ_SIZE} characters once its aliases (*name) are filled in`] };
  return readWorkflow(parsed.value, findRepeatedKeys(text));
};
