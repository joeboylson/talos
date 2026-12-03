// The pure part: the bakery's day as lines to read.
import type { Board } from "../../index";

export const shelfLines = (board: Board): string[] => board.tasks.map(({ title, step, status }) => `  ${title}: ${step} (${status})`);
