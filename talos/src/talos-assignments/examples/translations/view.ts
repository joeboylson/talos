// The pure part: the translation desk as lines to read.
import type { Board } from "../../index";

export const deskLines = (board: Board): string[] =>
  board.tasks.map(({ id, step, heldBecause }) => `  ${id}: ${step}${heldBecause ? ` (waits for a person: ${heldBecause})` : ""}`);
