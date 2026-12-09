import { join } from "node:path";
import { TALOS_FOLDER } from "../constants";

// How often talos looks for loops that changed, to tell the page.
export const LOOPS_REPORT_MS = 2000;

// Each session's loop and its history, kept by talos-loops under the session's name.
export const LOOPS_FOLDER = join(TALOS_FOLDER, "loops");
