// support-queue: three tickets go through triage, a reply, a review, a sign-off,
// sending, and a wait for the customer, with fake workers sending canned reports.
// One reply is sent back by the reviewer, one report is refused twice (so the board
// holds the ticket until a person releases it), one reply turns up a second problem
// (a follow-up), and finance ticks a refund.
// Run from the repo root: make example EXAMPLE=support-queue
import { addTask, createBoard, readWorkflow, release } from "../../index";
import type { Board, NewTask } from "../../index";
import { createClock, mustWork, ring, says, standing, tick, work } from "../kit/kit";
import type { Say, Script } from "../kit/kit";
import { supportWorkflow } from "./workflow";

const TICKETS: NewTask[] = [
  {
    id: "T1",
    title: "Refund for a double charge",
    type: "ticket",
    refs: { order: "4471" },
    requirements: [
      { id: "R1", text: "The reply gives the order number and the refund timeline", owner: "worker" },
      { id: "R2", text: "Finance has approved the refund", owner: "finance" },
    ],
  },
  { id: "T2", title: "Can't reset my password", type: "ticket", refs: { order: "none" } },
  { id: "T3", title: "My parcel arrived damaged", type: "ticket", refs: { order: "4502" } },
];

// What the fake workers send back, for the visits that aren't plain: each is the
// outputs of a FHIR report. Every other visit goes fine.
const SCRIPT: Script = {
  worker: "desk-agent",
  replies: {
    // A note and a question: the question goes to a person and is never kept; the
    // follow-up becomes a ticket of its own.
    "T1@reply": [
      says(
        ["summary", "Drafted the refund reply"],
        ["note", "question: Is a refund this size within my limit?"],
        ["note", "followup: Duplicate invoice emails | The customer also gets two invoice emails for every order"],
      ),
    ],
    "T1@sign-off": [says(["summary", "The reply is checked against the order"], ["check", "pass: R1 reply names order 4471 and promises the refund in 5 business days"])],
    // The first review sends the reply back; the second (not listed) passes it.
    "T2@review": [
      says(
        ["summary", "The reply is too curt"],
        ["check", "fail: policy on tone"],
        ["decision", "next:reply"],
        ["note", "Open with an apology; the customer has waited a week."],
      ),
    ],
    // No summary: the board refuses the report, twice running.
    "T3@triage": [says(["note", "Looked at it"]), says(["note", "Still looking at it"])],
  },
};

export const run = (say: Say): Board => {
  const workflow = readWorkflow(supportWorkflow);
  if ("problems" in workflow) throw new Error(workflow.problems.join("; "));
  const now = createClock();

  say("Three tickets arrive.");
  const start = TICKETS.reduce((board, ticket) => mustWork(addTask(board, ticket)), createBoard(workflow));

  say("\n== The desk works through what it can ==");
  const first = work(start, SCRIPT, now, say);
  say("\nWhere things stand:");
  standing(first).forEach(say);

  say("\n== Finance approves T1's refund. The support lead releases T3 ==");
  const approved = tick(first, "T1", "finance", { R2: "Approved in the refund queue" }, now(), say);
  const released = mustWork(release(approved, "T3", "the support lead", "Use the damaged-parcel macro; the photos are attached.", now()));
  say("T3: released by the support lead");
  const second = work(released, SCRIPT, now, say);
  say("\nWhere things stand:");
  standing(second).forEach(say);

  say("\n== The customers answer T1, T2 and T3. T1 is done, so its follow-up (FU1) starts ==");
  const third = work(ring(second, ["T1", "T2", "T3"], "customer-replied", { by: "the customer", atIso: now() }, say), SCRIPT, now, say);

  say("\n== The customer answers FU1 too ==");
  const last = work(ring(third, ["FU1"], "customer-replied", { by: "the customer", atIso: now() }, say), SCRIPT, now, say);
  say("\nAt the end of the day:");
  standing(last).forEach(say);
  return last;
};

if (import.meta.main) run((line) => console.log(line));
