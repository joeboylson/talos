// A translation desk. A rushed report is turned back until it's complete. The
// Japanese menu can't be done (no one has the glossary), fails twice, and waits
// for a person, who finds the glossary and releases it.
import { acceptReport, addTask, assign, createBoard, moveTask, readPipeline, releaseTask, reportAssignment, startAssignment, whatsNext, type Board, type Pipeline } from "../../index";
import { createClock, finished, mustWork, openAssignment } from "../kit/kit";
import { deskLines } from "./view";

type Document = { id: string; title: string; description: string };

export const runDesk = (pipelineValue: unknown, documents: readonly Document[], say: (line: string) => void): Board => {
  const now = createClock();
  let board = documents.reduce((built, document) => mustWork(addTask(built, document)), createBoard(readPipeline(pipelineValue) as Pipeline));
  board = documents.reduce((built, { id }) => mustWork(moveTask(built, id, "translating", { isConfirmed: true })), board);
  const begin = (taskId: string, who: string) => {
    board = mustWork(assign(board, taskId, { by: "desk lead", to: who, atIso: now() }));
    board = mustWork(startAssignment(board, openAssignment(board, taskId).id, now()));
    return openAssignment(board, taskId);
  };
  const send = (taskId: string, report: unknown, who: string) => {
    const result = reportAssignment(board, openAssignment(board, taskId).id, report);
    if ("refused" in result) return say(`${who}'s report on ${taskId} was turned back: ${result.refused.reason}`);
    board = mustWork(acceptReport(result.board, openAssignment(result.board, taskId).id));
    say(`${who} on ${taskId}: ${openAssignment(board, taskId).status}`);
  };

  // A rushed report: no checks, and a vague one at that. It's turned back.
  const german = begin("safety-sheet-de", "Klaus");
  send("safety-sheet-de", finished(german, now(), [["summary", "Done"], ["check", "looks fine"]]), "Klaus");
  send("safety-sheet-de", finished(german, now(), [["summary", "Translated both pages"], ["check", "pass: glossary terms rung and stile used"], ["check", "pass: numbers unchanged"]]), "Klaus");
  board = mustWork(moveTask(board, "safety-sheet-de", "proofreading", { isConfirmed: false }));
  const proof = begin("safety-sheet-de", "Ute");
  send("safety-sheet-de", finished(proof, now(), [["summary", "Read beside the original"], ["decision", "pass"]]), "Ute");
  board = mustWork(moveTask(board, "safety-sheet-de", "published", { isConfirmed: true }));

  // No glossary for the menu: two tries fail, and the task is held.
  for (const who of ["Aiko", "Kenji"]) {
    const attempt = begin("menu-ja", who);
    send("menu-ja", finished(attempt, now(), [["summary", "Stopped"]], { status: "failed", statusReason: { text: "There's no Japanese glossary for the café's dish names" } }), who);
  }
  const third = assign(board, "menu-ja", { by: "desk lead", to: "Yui", atIso: now() });
  if ("refused" in third) say(`A third try isn't made: ${third.refused.reason}`);

  // A person finds the glossary and lets it go on; the next try works.
  board = mustWork(releaseTask(board, "menu-ja", { by: "owner", why: "the glossary is in the shared drive", atIso: now() }));
  const fixed = begin("menu-ja", "Yui");
  send("menu-ja", finished(fixed, now(), [["summary", "Translated the menu with the glossary"], ["check", "pass: prices still in euros"]]), "Yui");

  say("The desk:");
  deskLines(board).forEach(say);
  say(`Held for a person: ${whatsNext(board).held.length}`);
  return board;
};
