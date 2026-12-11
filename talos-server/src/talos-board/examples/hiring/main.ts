// hiring: two candidates for a pastry chef job go through screening, reference
// checks, interviews, an offer, and a wait for the answer, with fake workers sending
// canned reports. One reference check turns up an open question (a spinoff), one
// candidate's file won't open (held, then released), and the interviews' requirements
// are ticked by the people who own them. The workers' briefing is shown once.
// Run from the repo root: make example EXAMPLE=hiring
import { addTask, createBoard, readWorkflow, release } from "../../index";
import type { Board, NewTask } from "../../index";
import { createClock, fails, mustWork, ring, says, standing, tick, work } from "../kit/kit";
import type { Say, Script } from "../kit/kit";
import { hiringWorkflow } from "./workflow";

const CANDIDATES: NewTask[] = [
  {
    id: "C1",
    title: "Alex Rivera, pastry chef",
    type: "candidate",
    refs: { referees: "two: a former head baker and a market manager" },
    requirements: [
      { id: "R1", text: "The baking exercise is marked", owner: "worker" },
      { id: "R2", text: "The tasting panel is done", owner: "hiring-manager" },
    ],
  },
  {
    id: "C2",
    title: "Bo Chen, pastry chef",
    type: "candidate",
    refs: { referees: "one: a hotel kitchen manager" },
    requirements: [{ id: "R1", text: "The phone screen is done", owner: "recruiter" }],
  },
];

// What the fake workers send back, for the visits that aren't plain: each is the
// outputs of a FHIR report. Every other visit goes fine.
const SCRIPT: Script = {
  worker: "hiring-assistant",
  replies: {
    // The first referee can't say why Alex left, so there is a question to follow up.
    // The second check is the last pass the workflow allows, and makes no spinoff.
    "C1@check-references": [
      says(
        ["summary", "The first referee confirms the dates"],
        ["check", "pass: first referee confirms the dates"],
        ["note", "spinoff: Reach the second referee | The first referee confirmed the dates but not why Alex left"],
      ),
      says(["summary", "Both referees are positive"], ["check", "pass: both referees confirm the dates and why Alex left"]),
    ],
    "C1-S1@check-references": [says(["summary", "The second referee says Alex left to study"], ["check", "pass: second referee reached"])],
    "C1@interview": [says(["summary", "The baking exercise is marked"], ["check", "pass: R1 exercise marked 9 out of 10"])],
    // The file won't open, twice running, so the board holds the candidate.
    "C2@screen": [fails("the application file would not open"), fails("the application file would still not open")],
  },
};

// The part of a briefing about the task: everything before the step's own
// instructions and how to report.
const aboutTheTask = (briefing: string): string[] => {
  const parts = briefing.split("\n\n");
  return parts.slice(0, parts.findIndex((part) => part.startsWith("Your step"))).flatMap((part) => part.split("\n"));
};

export const run = (say: Say): Board => {
  const workflow = readWorkflow(hiringWorkflow);
  if ("problems" in workflow) throw new Error(workflow.problems.join("; "));
  const now = createClock();
  // What a real worker would be sent when it is given the last reference check.
  const script: Script = {
    ...SCRIPT,
    briefed: (id, step, briefing) => {
      if (!briefing.includes("THIS IS THE FINAL PASS")) return;
      say(`${id} is given ${step} for the last time, with this briefing about the task:`);
      aboutTheTask(briefing).forEach((line) => say(`    | ${line}`));
    },
  };

  say("Two candidates apply.");
  const start = CANDIDATES.reduce((board, candidate) => mustWork(addTask(board, candidate)), createBoard(workflow));

  say("\n== The assistant screens and checks references ==");
  const first = work(start, script, now, say);
  say("\nWhere things stand:");
  standing(first).forEach(say);

  say("\n== The hiring manager ticks C1's tasting panel. The recruiter releases C2 ==");
  const panelled = tick(first, "C1", "hiring-manager", { R2: "Tasting panel on Wednesday: a strong yes" }, now(), say);
  const released = mustWork(release(panelled, "C2", "the recruiter", "Bo emailed a PDF; use that one.", now()));
  say("C2: released by the recruiter");
  const second = work(released, script, now, say);
  say("\nWhere things stand:");
  standing(second).forEach(say);

  say("\n== The recruiter ticks C2's phone screen. Alex answers the offer ==");
  const screened = tick(second, "C2", "recruiter", { R1: "Phone screen on Tuesday: good" }, now(), say);
  const third = work(ring(screened, ["C1"], "offer-answered", { by: "the candidate", atIso: now() }, say), script, now, say);

  say("\n== Bo answers the offer too ==");
  const last = work(ring(third, ["C2"], "offer-answered", { by: "the candidate", atIso: now() }, say), script, now, say);
  say("\nAt the end:");
  standing(last).forEach(say);
  return last;
};

if (import.meta.main) run((line) => console.log(line));
