// A household's repair list, kept in a file between days. On the first day,
// jobs are given out and one is half done when the day ends. On the second, a
// fresh start reads the file and picks up exactly where it stopped.
import { acceptReport, addTask, assign, briefingFor, createBoard, moveTask, readBoard, readPipeline, reportAssignment, startAssignment, type Board, type Pipeline } from "../../index";
import { createClock, finished, mustWork, openAssignment } from "../kit/kit";
import { nextLines } from "./view";

type Job = { id: string; title: string; description: string };
const now = createClock();

export const firstDay = (pipelineValue: unknown, jobs: readonly Job[], say: (line: string) => void): string => {
  let board = jobs.reduce((built, job) => mustWork(addTask(built, job)), createBoard(readPipeline(pipelineValue) as Pipeline));
  board = jobs.reduce((built, { id }) => mustWork(moveTask(built, id, "fixing", { isConfirmed: true })), board);
  board = mustWork(assign(board, "kitchen-tap", { by: "Sam", to: "Alex", atIso: now() }));
  board = mustWork(startAssignment(board, openAssignment(board, "kitchen-tap").id, now()));
  board = mustWork(reportAssignment(board, openAssignment(board, "kitchen-tap").id, finished(openAssignment(board, "kitchen-tap"), now(), [["summary", "New washer"], ["check", "pass: no drip after 10 minutes"]])));
  board = mustWork(assign(board, "hall-light", { by: "Sam", to: "Alex", atIso: now() }));
  board = mustWork(startAssignment(board, openAssignment(board, "hall-light").id, now()));
  say("End of day one. Still to do:");
  nextLines(board).forEach(say);
  // Only the file is kept.
  return JSON.stringify(board);
};

export const secondDay = (saved: string, say: (line: string) => void): Board => {
  const read = readBoard(JSON.parse(saved));
  if ("problem" in read) throw new Error(read.problem);
  let board = read;
  say("Day two, from the file alone:");
  nextLines(board).forEach(say);
  board = mustWork(acceptReport(board, openAssignment(board, "kitchen-tap").id));
  board = mustWork(moveTask(board, "kitchen-tap", "fixed", { isConfirmed: true }));
  // Alex comes back to the hall light, and the briefing says what's needed.
  const briefing = briefingFor(board, openAssignment(board, "hall-light").id)!;
  say(`Alex reads: ${briefing.step!.rules}`);
  board = mustWork(reportAssignment(board, briefing.assignment.id, finished(briefing.assignment, now(), [["summary", "Tightened a loose wire in the switch"], ["check", "pass: no flicker after 20 door slams"]])));
  board = mustWork(acceptReport(board, openAssignment(board, "hall-light").id));
  board = mustWork(moveTask(board, "hall-light", "fixed", { isConfirmed: true }));
  say("End of day two. Still to do:");
  nextLines(board).forEach(say);
  return board;
};
