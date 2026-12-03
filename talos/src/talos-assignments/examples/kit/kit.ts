// What the examples share: a clock that moves on a minute at a time (so runs
// are the same every time), changes that must work, and keeping a run.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { REPORT_FORMAT, type Board, type Change, type FhirTask } from "../../index";

export const createClock = (startIso = "2026-12-01T09:00:00.000Z") => {
  let minutes = 0;
  return () => new Date(Date.parse(startIso) + 60_000 * minutes++).toISOString();
};

// The board a change made. A refusal here is a bug in the example.
export const mustWork = (change: Change): Board => {
  if ("refused" in change) throw new Error(`refused (${change.refused.code}): ${change.refused.reason}`);
  return change.board;
};

// What someone who did the work sends back: the assignment, finished.
export const finished = (assignment: FhirTask, endIso: string, outputs: [string, string][], more: Partial<FhirTask> = {}): FhirTask => ({
  ...assignment,
  status: "completed",
  executionPeriod: { start: assignment.executionPeriod?.start ?? endIso, end: endIso },
  output: outputs.map(([text, valueString]) => ({ type: { text }, valueString })),
  ...more,
});

export const openAssignment = (board: Board, taskId: string): FhirTask => board.assignments.findLast(({ task }) => task === taskId)!.fhir;

// The run is kept to open: what was said, and the board as it ended.
export const keepRun = (folder: string, said: readonly string[], board: Board): void => {
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "output.txt"), `${said.join("\n")}\n`);
  writeFileSync(join(folder, "board.json"), `${JSON.stringify(board, null, 2)}\n`);
};

export { REPORT_FORMAT };
