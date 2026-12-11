// bakery-orders: three orders go through checking, baking, cooling and tasting, with
// fake workers sending canned reports. One order's tasting finds a bad tray (a
// spinoff) and a recipe idea (a follow-up), the oven breaks for another (held, then
// released), and a customer confirms a pickup time (a person's tick).
// Run from the repo root: make example EXAMPLE=bakery-orders
import { addTask, createBoard, readWorkflow, release } from "../../index";
import type { Board, NewTask } from "../../index";
import { createClock, fails, mustWork, ring, says, standing, tick, work } from "../kit/kit";
import type { Say, Script } from "../kit/kit";
import { bakeryWorkflow } from "./workflow";

const ORDERS: NewTask[] = [
  {
    id: "O1",
    title: "Birthday cake for Sam's party",
    type: "cake",
    refs: { pickup: "Thursday" },
    requirements: [
      { id: "R1", text: 'The message on the cake reads "Happy 7th Birthday, Sam"', owner: "worker" },
      { id: "R2", text: "The customer has confirmed the pickup time", owner: "customer" },
    ],
  },
  { id: "O2", title: "Twelve rye loaves for the market stall", type: "loaves", refs: { pickup: "Friday, 7am" } },
  { id: "O3", title: "Cookie box for the school fair", type: "cookies", refs: { pickup: "Saturday" } },
];

// What the fake workers send back, for the visits that aren't plain: each is the
// outputs of a FHIR report. Every other visit goes fine.
const SCRIPT: Script = {
  worker: "bakery-hand",
  replies: {
    // The oven trips twice running, so the board holds the cookies for a person.
    "O3@bake": [fails("the oven tripped its breaker"), fails("the oven is still down")],
    "O1@hand-over": [says(["summary", "The cake is boxed with its message"], ["check", "pass: R1 message piped as asked: Happy 7th Birthday, Sam"])],
    // The first tasting finds a bad tray and a recipe idea; the second, the last
    // one the workflow allows, only confirms the redo fixed it.
    "O2@taste": [
      says(
        ["summary", "The crust is too dark on the last tray"],
        ["check", "pass: crumb and flavour"],
        ["check", "fail: crust on the last four loaves"],
        ["decision", "pass"],
        ["note", "spinoff: Re-bake four loaves | The last tray's crust is too dark; bake them ten minutes less"],
        ["note", "followup: Trial rye with less molasses | The taster found the flavour a little sweet"],
      ),
      says(["summary", "The re-baked loaves are right"], ["check", "pass: crumb, flavour and crust"], ["decision", "pass"]),
    ],
  },
};

export const run = (say: Say): Board => {
  const workflow = readWorkflow(bakeryWorkflow);
  if ("problems" in workflow) throw new Error(workflow.problems.join("; "));
  const now = createClock();

  say("Monday morning: three orders come in.");
  const start = ORDERS.reduce((board, order) => mustWork(addTask(board, order)), createBoard(workflow));

  say("\n== The hands check, bake and taste what they can ==");
  const first = work(start, SCRIPT, now, say);
  say("\nWhere things stand:");
  standing(first).forEach(say);

  say("\n== The oven timer rings for O1 and O2. The shop owner sees the cookies are held, has the oven fixed, and releases them ==");
  const cooled = ring(first, ["O1", "O2"], "cooled", { by: "the oven timer", atIso: now() }, say);
  const released = mustWork(release(cooled, "O3", "the shop owner", "The oven is fixed; carry on.", now()));
  say("O3: released by the shop owner");
  const second = work(released, SCRIPT, now, say);
  say("\nWhere things stand:");
  standing(second).forEach(say);

  say("\n== The customer phones to confirm O1's pickup time. The cookies and the re-bake come out of the oven ==");
  const confirmed = tick(second, "O1", "customer", { R2: "Phoned: Thursday at 4pm" }, now(), say);
  const third = work(ring(confirmed, ["O3", "O2-S1"], "cooled", { by: "the oven timer", atIso: now() }, say), SCRIPT, now, say);

  say("\n== The rye is done, so the trial rye (FU1) it asked for can start ==");
  const last = work(ring(third, ["FU1"], "cooled", { by: "the oven timer", atIso: now() }, say), SCRIPT, now, say);
  say("\nAt the end of the day:");
  standing(last).forEach(say);
  return last;
};

if (import.meta.main) run((line) => console.log(line));
