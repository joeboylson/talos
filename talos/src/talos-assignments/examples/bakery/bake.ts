// A bakery's day: orders go through baking and tasting. The rye comes out too
// sour, so the taster sends it back, and it's baked again with a note.
import { acceptReport, addNote, addTask, assign, createBoard, moveTask, readPipeline, reportAssignment, startAssignment, whatsNext, type Board, type Pipeline } from "../../index";
import { createClock, finished, mustWork, openAssignment } from "../kit/kit";
import { shelfLines } from "./view";

type Order = { id: string; title: string; description: string };

export const runBakery = (pipelineValue: unknown, orders: readonly Order[], say: (line: string) => void): Board => {
  const now = createClock();
  const pipeline = readPipeline(pipelineValue) as Pipeline;
  let board = orders.reduce((built, order) => mustWork(addTask(built, order)), createBoard(pipeline));

  // Into the oven: that changes the status, so it's confirmed.
  const tooSoon = moveTask(board, "sourdough-2", "baking", { isConfirmed: false });
  if ("refused" in tooSoon) say(`Not without a yes: ${tooSoon.refused.reason}`);
  board = orders.reduce((built, { id }) => mustWork(moveTask(built, id, "baking", { isConfirmed: true })), board);

  const work = (taskId: string, who: string, outputs: [string, string][]) => {
    board = mustWork(assign(board, taskId, { by: "head baker", to: who, atIso: now() }));
    board = mustWork(startAssignment(board, openAssignment(board, taskId).id, now()));
    board = mustWork(reportAssignment(board, openAssignment(board, taskId).id, finished(openAssignment(board, taskId), now(), outputs)));
    // The head baker reads each report.
    board = mustWork(acceptReport(board, openAssignment(board, taskId).id));
    say(`${who} on ${taskId}: ${outputs.map(([type, text]) => `${type} ${text}`).join("; ")}`);
  };

  work("sourdough-2", "Ana", [["summary", "Baked two loaves"], ["check", "pass: inside 96°C"]]);
  work("rye-1", "Ana", [["summary", "Baked one rye"], ["check", "pass: inside 98°C"]]);
  orders.forEach(({ id }) => (board = mustWork(moveTask(board, id, "tasting", { isConfirmed: false }))));
  work("sourdough-2", "Lee", [["summary", "Tasted"], ["decision", "pass"]]);
  work("rye-1", "Lee", [["summary", "Tasted: too sour for Sam"], ["decision", "send-back:baking"], ["note", "Shorter rise, less starter"]]);

  // Back to baking (same status, so no yes needed), with the taster's note.
  board = mustWork(moveTask(board, "rye-1", "baking", { isConfirmed: false }));
  board = mustWork(addNote(board, { task: "rye-1", by: "head baker", atIso: now(), text: "Sam asked for mild" }));
  work("rye-1", "Ana", [["summary", "Baked again, shorter rise"], ["check", "pass: tastes mild"]]);
  board = mustWork(moveTask(board, "rye-1", "tasting", { isConfirmed: false }));
  work("rye-1", "Lee", [["summary", "Tasted again"], ["decision", "pass"]]);
  orders.forEach(({ id }) => (board = mustWork(moveTask(board, id, "ready", { isConfirmed: true }))));

  say("On the shelf:");
  shelfLines(board).forEach(say);
  say(`Reports still to look at: ${whatsNext(board).toCheck.length}`);
  return board;
};
