import { join } from "node:path";
import { TALOS_FOLDER } from "../constants";

// A run due longer ago than this was missed while the machine was off, not
// just waiting for the next check.
export const LOOP_LATE_MS = 60_000;

// How often talos looks for loops that changed, to tell the page.
export const LOOPS_REPORT_MS = 2000;

// How often the session runner checks its loops; well under LOOP_LATE_MS.
export const LOOP_CHECK_MS = 10_000;

// One file per loop, which the talos command and the page change, and one
// history per loop, which only the session runner adds to. So a change never
// overwrites the history.
export const LOOPS_FOLDER = join(TALOS_FOLDER, "loops");
export const loopFile = (sessionName: string): string => join(LOOPS_FOLDER, `${sessionName}.json`);
export const historyFile = (sessionName: string): string => join(LOOPS_FOLDER, `${sessionName}.history.jsonl`);
