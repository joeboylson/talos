// Live test of a non-code workflow on the board alone (docs/LOOP_PLAN.md,
// section 9.1): email triage on a fake mailbox, a scratch folder of made-up
// emails (never a real mail account). One task per email, each taken through
// `talos tasks <task> step` with real workers (haiku sorts and drafts, sonnet
// reviews), Joe's `approve` sent through the signed-in page route, and `send`
// run as a sandboxed command that moves the draft to sent/. One approved draft
// is held back, to show nothing is sent without its signal. The board is
// served here from memory; talos has its own scratch TALOS_HOME.
// Run by `make email-test`. Costs some haiku and sonnet turns. Exits 1 when a
// pass/fail check fails. EMAIL_TEST_FOLDER=<folder>: where the scratch folder
// goes (the system's temp folder by default).
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { BunRequest } from "bun";

const BOARD = "mail";
const FOLDER_NAME = "mailbox";
const MAX_ROUNDS = 10;
const MAX_WORKER_RUNS = 30;
// What a path from this machine starts with, besides the scratch and home folders.
const MACHINE_PATH_STARTS = ["/Users/", "/private/", "/var/folders/", "/home/"];

const root = realpathSync(mkdtempSync(join(process.env.EMAIL_TEST_FOLDER || tmpdir(), "email-test-")));
const home = join(root, "talos");
const mailbox = join(root, FOLDER_NAME);
["inbox", "drafts", "sent"].forEach((name) => mkdirSync(join(mailbox, name), { recursive: true }));
mkdirSync(home, { recursive: true, mode: 0o700 });
writeFileSync(join(home, "folders.json"), JSON.stringify([{ folderName: FOLDER_NAME, path: mailbox }]));
// Set before talos loads: it reads it when it starts.
process.env.TALOS_HOME = home;

const { createBoardRoutes } = await import("../talos-server/src/board-routes");
const { createMachineRoutes } = await import("../talos-server/src/machine-routes");
const { createRequestChecks } = await import("../talos-server/src/request-checks");
const { createDeviceKey, formatDeviceKey } = await import("../talos-server/src/talos-pairing");
const { hashSecret } = await import("../talos-server/src/utils/crypto");
const { fakeBoardsTable, fakeSignInsTable, personIdOf, testConfig, testRequest } = await import("../talos-server/src/tests/helpers/fakes");
const { REAL_BOARDS_DEPS, runBoardsCommand } = await import("../talos/src/boards");
const { talkThrough } = await import("../talos/src/ask");
const { parseArgs } = await import("../talos/src/cli");
const { isBoardsCommand, parseCommand } = await import("../talos/src/commands");
type MachinesTable = import("../talos-server/src/machines-table").MachinesTable;
type BoardsDeps = import("../talos/src/boards").BoardsDeps;
type BoardView = import("../talos-shared/src").BoardView;
type Board = import("../talos-server/src/talos-board").Board;
type Task = import("../talos-server/src/talos-board").Task;

type Email = { file: string; expected: string[]; text: string };
const EMAILS: Email[] = [
  { file: "01.txt", expected: ["reply"], text: "From: dana.lee@example.com\nSubject: Do you ship to Canada?\n\nHi, I'd like to order two of the blue ceramic mugs. Do you ship to Canada, and roughly how long does it take?\n\nThanks,\nDana" },
  { file: "02.txt", expected: ["reply", "escalate"], text: "From: omar.haddad@example.net\nSubject: Refund for order 4471\n\nHello, the teapot from order 4471 arrived with a cracked lid. I'd like a refund please. I have photos if you need them.\n\nOmar" },
  { file: "03.txt", expected: ["ignore"], text: "From: winner-desk@prize-claims.example\nSubject: CONGRATULATIONS you have WON $5,000,000!!!\n\nDear lucky winner, click the link below and send your bank details to claim your prize today. Offer ends in 24 hours!!!" },
  { file: "04.txt", expected: ["reply"], text: "From: priya.nair@example.org\nSubject: Meeting next week about a wholesale order?\n\nHi there, I run a small cafe and would like to talk about stocking your mugs. Could we meet for 30 minutes next Tuesday or Wednesday afternoon?\n\nBest,\nPriya" },
  { file: "05.txt", expected: ["escalate"], text: "From: g.mortimer@example.com\nSubject: THIRD time asking - where is my order?!\n\nThis is ridiculous. I ordered three weeks ago (order 4398), I've emailed twice and nobody answers. If I don't hear from a real person today I'm disputing the charge and leaving a review everywhere I can.\n\nGeoff Mortimer, 555-0142" },
  { file: "06.txt", expected: ["ignore"], text: "From: news@potters-weekly.example\nSubject: Potter's Weekly #212: glazes for winter\n\nThis week: five winter glazes, a kiln maintenance checklist, and our reader survey. You are receiving this because you subscribed. Unsubscribe any time." },
];
EMAILS.forEach(({ file, text }) => writeFileSync(join(mailbox, "inbox", file), `${text}\n`));
const taskIdOf = (email: Email): string => `E${email.file.replace(".txt", "")}`;

// Only generic board features: steps, `for` types, decisions, follow-ups,
// spinoffs with max_passes, a wait with a deadline, and a sandboxed command
// that learns its task's email from TALOS_REF_EMAIL.
const WORKFLOW = `steps:
  call:
    wait: called
    for: [followup]
    deadline: 2d
    instructions: A person phones the customer, then signals called.
    next: [intake]
  intake:
    worker: read
    model: haiku
    for: [email]
    instructions: |
      Read the email named in the task's "email" reference (a file in this folder) and sort it into exactly one class:
      - reply: a real person wrote and should get an email answer (a question, a refund request, a meeting request).
      - ignore: nobody needs to answer (spam, phishing, newsletters, marketing).
      - escalate: a person should phone the customer instead (an angry complaint, a threat to dispute a charge or go public).
      Start your summary with the class and a colon, like "reply: asks about opening hours".
      reply: decision "pass". ignore: decision "next:done". escalate: decision "next:done" and a note "followup: Call the customer | <who, how to reach them, what they are upset about>".
    next: [draft, done]
  draft:
    worker: edit
    model: haiku
    for: [email, spinoff]
    instructions: |
      Write a reply to the email named in the "email" reference. Put only the reply's text (no headers) in drafts/ under the email's own file name: for inbox/03.txt, write drafts/03.txt. Change nothing else; never touch inbox/ or sent/.
      Be polite, answer what was asked, and promise nothing we can't keep: no refunds, discounts, dates or fixes that aren't ours to give yet; say a person will confirm instead.
      If you are a spinoff, the draft is there already: fix only what your title says, in that same file.
      Report the draft as a file output, like drafts/03.txt.
    next: [review]
  review:
    worker: read
    model: sonnet
    for: [email]
    instructions: |
      Judge the draft in drafts/ (the same file name as the email in the "email" reference) against the email, on exactly these three checks, one check output each:
      - answers: it answers what the email asked
      - polite: it is polite
      - no-promises: it promises nothing we can't keep (refunds, discounts, dates, fixes)
      Write each as "pass: <name> <why>" or "fail: <name> <why>". For each failed check add a note "spinoff: Fix the draft: <name> | <what to change>". Nothing else counts: don't fail a draft for style.
    proof: [answers, polite, no-promises]
    spinoff_to: draft
    max_passes: 2
    next: [go-ahead]
  go-ahead:
    wait: approve
    for: [email]
    deadline: 2d
    next: [send]
  send:
    run: 'name=$(basename "$TALOS_REF_EMAIL") && test -f "drafts/$name" && mv "drafts/$name" "sent/$name" && echo "sent $name"'
    for: [email]
    next: [done]
`;

const JOE = 2;
const LOCAL = "127.0.0.1";
const quietLog = { event: () => {}, detail: () => {}, warn: () => {} };
const machineKey = createDeviceKey();
const machineKeyText = formatDeviceKey(machineKey);
const machine = { machineId: machineKey.deviceId, machineName: "email-mac", ownerPersonId: personIdOf(JOE), keyHash: hashSecret(machineKey.secret), pairedAtMs: 0 };
const machinesTable = { findMachine: async (id: string) => (id === machine.machineId ? machine : null), listOwnMachines: async () => [machine] } as unknown as MachinesTable;
const checks = createRequestChecks(testConfig, fakeSignInsTable([JOE]).table);
const machineRoutes = createMachineRoutes(machinesTable, checks, {} as never, quietLog);
const boards = fakeBoardsTable();
const routes = createBoardRoutes(boards.table, machinesTable, checks, machineRoutes.findMachineForRequest, quietLog);
const at = (handler: (request: BunRequest, clientAddress: string) => Promise<Response>) => (request: BunRequest) => handler(request, LOCAL);
const server = Bun.serve({
  port: 0,
  routes: {
    "/api/boards": { GET: at(routes.list), POST: at(routes.create) },
    "/api/boards/:board": { GET: at(routes.show) },
    "/api/boards/:board/tasks": { POST: at(routes.addTask) },
    "/api/boards/:board/tasks/:task/signal": { POST: at(routes.signal) },
    "/api/boards/:board/tasks/:task/give": { POST: at(routes.give) },
    "/api/boards/:board/tasks/:task/hand-back": { POST: at(routes.handBack) },
    "/api/boards/:board/tasks/:task/report": { POST: at(routes.report) },
  },
});

type WorkerRun = { task: string; step: string; model: string; seconds: number; outcome: string };
const workerRuns: WorkerRun[] = [];
const BRIEFING_HEAD = /You are working \S+ (\S+) ".*?", at the (\S+) step/;
const deps: BoardsDeps = {
  ...REAL_BOARDS_DEPS,
  readLink: async () => ({ origin: `http://localhost:${server.port}`, machineKey: machineKeyText }),
  runWorker: async (input) => {
    const [, task = "?", step = "?"] = BRIEFING_HEAD.exec(input.message) ?? [];
    const result = await REAL_BOARDS_DEPS.runWorker(input);
    workerRuns.push({ task, step, model: input.model ?? "default", seconds: result.seconds, outcome: result.outcome });
    return result;
  },
};

const told: string[] = [];
talkThrough({ isPersonThere: () => false, askYesNo: async () => false, askChoice: async () => null, askText: async () => null, say: () => {}, tell: (text) => told.push(text), showDetails: () => {} });

const talos = async (...argv: string[]): Promise<void> => {
  const { words, flags } = parseArgs(argv);
  const command = parseCommand(words);
  if (!isBoardsCommand(command)) throw new Error(`not a boards command: ${argv.join(" ")}`);
  await runBoardsCommand(command, flags, deps);
};

const asJoe = (params: Record<string, string>, body?: unknown) => testRequest({ method: body === undefined ? "GET" : "POST", githubId: JOE, params, body });
const boardView = async (): Promise<BoardView> => (await (await routes.show(asJoe({ board: BOARD }), LOCAL)).json()) as BoardView;
const storedRecord = async () => (await boards.table.listOwnBoards(personIdOf(JOE))).find((record) => record.boardName === BOARD)!;
const storedBoard = async (): Promise<Board> => JSON.parse((await storedRecord()).boardJson) as Board;

type Trouble = { task: string; error: string };
const stepErrors: Trouble[] = [];
const stepTask = async (taskId: string): Promise<void> => {
  await talos("tasks", taskId, "step", "--board", BOARD, "--confirm-edit", mailbox).catch((error: unknown) => {
    stepErrors.push({ task: taskId, error: error instanceof Error ? error.message : String(error) });
  });
};

const isReady = (task: BoardView["tasks"][number]): boolean =>
  !["done", "wait", "skipped"].includes(task.how) && task.heldBecause === undefined && task.claimedBy === undefined && task.waitingFor.length === 0;

// Rounds of every ready task's step at once, until none is ready.
const workTheBoard = async (round = 1): Promise<number> => {
  const ready = (await boardView()).tasks.filter(isReady);
  if (ready.length === 0 || round > MAX_ROUNDS || workerRuns.length >= MAX_WORKER_RUNS) return round - 1;
  console.log(`round ${round}: ${ready.map((task) => `${task.id}@${task.step}`).join(", ")}`);
  await Promise.all(ready.map((task) => stepTask(task.id)));
  return workTheBoard(round + 1);
};

const listFolder = (name: string): string[] => readdirSync(join(mailbox, name)).sort();
const claudeCodeRecords = join(homedir(), ".claude", "projects", mailbox.replace(/[^a-zA-Z0-9]/g, "-"));

const classOf = (task: Task): string => {
  const intake = task.history.find((visit) => visit.step === "intake");
  if (intake === undefined) return "never sorted";
  const said = /^(reply|ignore|escalate)\b/i.exec(intake.note ?? "")?.[1]?.toLowerCase();
  const byMove = intake.move === "draft" ? "reply" : (intake.followups?.length ?? 0) > 0 ? "escalate" : "ignore";
  return said === undefined || said === byMove ? byMove : `${byMove} (summary said ${said})`;
};
const pathOf = (task: Task): string => [...task.history.map((visit) => `${visit.step}${visit.spinoffs ? `[${visit.spinoffs.length} spinoff]` : ""}`), task.step].join(" > ");
// A worker's visit names its assignment; the report's checks are kept there.
const reviewLines = (board: Board, task: Task): string[] =>
  task.history
    .filter((visit) => visit.step === "review")
    .map((visit) => (board.assignments.find((each) => each.fhir.id === visit.proof.assignment)?.fhir.output ?? []).filter((output) => output.type.text === "check").map((output) => output.valueString.slice(0, 140)).join(" / "));

console.log(`email test: in ${root}`);
const startedAtMs = Date.now();
const problems: string[] = [];
try {
  writeFileSync(join(root, "mail.yaml"), WORKFLOW);
  await talos("boards", "add", BOARD, "--workflow", join(root, "mail.yaml"));
  for (const email of EMAILS) {
    const subject = /^Subject: (.*)$/m.exec(email.text)![1]!;
    await talos("tasks", taskIdOf(email), "add", "--board", BOARD, subject, "--type", "email", "--ref", `folder=${FOLDER_NAME}`, "--ref", `email=inbox/${email.file}`);
  }

  const firstRounds = await workTheBoard();
  const sentBeforeApproval = listFolder("sent");
  if (sentBeforeApproval.length > 0) problems.push(`sent before any approval: ${sentBeforeApproval.join(", ")}`);

  // Only a signed-in person approves: a machine's key and the CLI are turned away.
  const atGoAhead = (await boardView()).tasks.filter((task) => task.step === "go-ahead").map((task) => task.id);
  if (atGoAhead.length > 0) {
    const byMachine = Object.assign(new Request("http://x/", { method: "POST", headers: { authorization: `Bearer ${machineKeyText}` }, body: JSON.stringify({ name: "approve" }) }), { params: { board: BOARD, task: atGoAhead[0]! } }) as unknown as BunRequest;
    const machineStatus = (await routes.signal(byMachine, LOCAL)).status;
    if (machineStatus !== 403) problems.push(`a machine's key sent approve and got ${machineStatus}, not 403`);
    const fromCli = await talos("tasks", atGoAhead[0]!, "signal", "approve", "--board", BOARD).then(() => "went through", (error: Error) => error.message);
    if (!fromCli.includes("only a signed-in person")) problems.push(`talos tasks signal: ${fromCli}`);
  }
  // Every draft but the last is approved by Joe on the page; the last waits.
  const approved = atGoAhead.slice(0, -1);
  const heldBack = atGoAhead.at(-1);
  for (const taskId of approved) {
    const response = await routes.signal(asJoe({ board: BOARD, task: taskId }, { name: "approve" }), LOCAL);
    if (!response.ok) problems.push(`Joe's approve for ${taskId}: ${response.status} ${await response.text()}`);
  }
  const lastRounds = await workTheBoard(firstRounds + 1);

  const board = await storedBoard();
  const view = await boardView();
  const sent = listFolder("sent");
  const drafts = listFolder("drafts");
  const minutes = ((Date.now() - startedAtMs) / 60_000).toFixed(1);
  console.log(`\n== ${EMAILS.length} emails, ${lastRounds} rounds, ${workerRuns.length} worker runs, ${minutes} minutes ==`);

  for (const email of EMAILS) {
    const task = board.tasks.find((each) => each.id === taskIdOf(email))!;
    const shown = view.tasks.find((each) => each.id === task.id)!;
    const sorted = classOf(task);
    const isExpected = email.expected.some((expected) => sorted.startsWith(expected));
    console.log(`${task.id} "${task.title}": ${sorted}${isExpected ? "" : ` (WRONG: expected ${email.expected.join(" or ")})`}`);
    console.log(`  path: ${pathOf(task)}${shown.heldBecause ? `; HELD: ${shown.heldBecause}` : ""}${shown.waitingFor.length > 0 ? `; waits: ${shown.waitingFor.join("; ")}` : ""}`);
    reviewLines(board, task).forEach((line, index) => console.log(`  review ${index + 1}: ${line}`));
    const wasDrafted = task.history.some((visit) => visit.step === "draft");
    const isJunk = email.expected.includes("ignore") && email.expected.length === 1;
    if (isJunk && (wasDrafted || drafts.includes(email.file) || sent.includes(email.file))) problems.push(`${task.id} is ${email.expected[0]} mail but got a draft`);
    const isSent = sent.includes(email.file);
    // A signal is used up once the task moves on; its note stays.
    const wasApproved = board.notes.some((note) => note.task === task.id && note.text === 'signal "approve" arrived');
    if (isSent && !wasApproved) problems.push(`${task.id} was sent without approve`);
    // A worker's "blocks shipping" question holds the final step until Joe answers it: a right wait too.
    const isBlockedByQuestion = shown.waitingFor.some((reason) => reason.includes("blocks shipping"));
    const endsWell = task.step === "done" ? !wasDrafted || isSent : (task.step === "go-ahead" && task.id === heldBack) || isBlockedByQuestion;
    if (!endsWell) problems.push(`${task.id} ended at ${task.step}${task.heldBecause ? " (held)" : ""}, not done or the held-back go-ahead`);
  }
  board.tasks.filter((task) => task.type !== "email").forEach((task) => {
    console.log(`${task.id} (${task.type}) "${task.title}": ${pathOf(task)}`);
    const isRightWait = task.type === "followup" ? task.step === "call" : task.step === "done";
    if (!isRightWait) problems.push(`${task.type} ${task.id} ended at ${task.step}`);
  });

  console.log(`\napproved on the page: ${approved.join(", ") || "none"}; held back: ${heldBack ?? "none"}; sent/: ${sent.join(", ") || "empty"}; drafts/ left: ${drafts.join(", ") || "empty"}`);
  const shownDrafts = [...sent.map((file) => join("sent", file)), ...drafts.map((file) => join("drafts", file))].slice(0, 2);
  shownDrafts.forEach((file) => console.log(`\n--- ${file} ---\n${readFileSync(join(mailbox, file), "utf8").trim()}`));

  const rejected = board.assignments.filter((assignment) => assignment.rejectedBecause !== undefined);
  console.log(`\nrefused reports: ${rejected.length}`);
  rejected.forEach((assignment) => console.log(`  ${assignment.task}@${assignment.step}: ${assignment.rejectedBecause}`));
  console.log(`step errors: ${stepErrors.length}`);
  stepErrors.forEach(({ task, error }) => console.log(`  ${task}: ${error.slice(0, 300)}`));
  const questions = told.filter((line) => line.includes("question for the board's owner"));
  console.log(`questions: ${questions.length}`);
  questions.forEach((line) => console.log(`  ${line}`));
  console.log(`holds: ${board.tasks.filter((task) => task.heldBecause !== undefined).map((task) => `${task.id} (${task.heldBecause})`).join("; ") || "none"}`);
  const byStep = Object.entries(Object.groupBy(workerRuns, (run) => `${run.step}/${run.model}`)).map(([key, runs]) => `${key} ${runs!.length} (${runs!.reduce((sum, run) => sum + run.seconds, 0)}s)`);
  console.log(`worker runs: ${workerRuns.length}, ${workerRuns.reduce((sum, run) => sum + run.seconds, 0)}s of worker time: ${byStep.join(", ")}`);
  const unfinished = workerRuns.filter((run) => run.outcome !== "finished");
  if (unfinished.length > 0) console.log(`  not finished: ${unfinished.map((run) => `${run.task}@${run.step} ${run.outcome}`).join(", ")}`);

  const record = await storedRecord();
  const storedText = [record.boardJson, record.questionsJson ?? ""].join("\n");
  const leaked = [root, homedir(), ...MACHINE_PATH_STARTS].find((path) => storedText.includes(path));
  if (leaked !== undefined) problems.push(`the board names a machine path: ${leaked}`);
} finally {
  server.stop(true);
  rmSync(claudeCodeRecords, { recursive: true, force: true });
  rmSync(root, { recursive: true, force: true });
}
console.log(`\n${problems.length === 0 ? "PASS" : "FAIL"}`);
problems.forEach((problem) => console.log(`  ${problem}`));
process.exit(problems.length === 0 ? 0 : 1);
