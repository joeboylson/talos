# Talos: tasks on a board, worked by managers and workers

## Why

- **Tasks and sub-tasks.** Work comes in different sizes. A big piece breaks into smaller ones, and the big one can't finish until its pieces do. That's how real work is shaped, whether it's code or a customer request.
- **Workflows with routes.** Every kind of work moves through its own steps, and not in a straight line. A task can go back, skip ahead or take a different path depending on what it is. The route lives in the workflow you write, so the board fits the work instead of the other way round.
- **Workers and managers.** Splitting the roles keeps each agent simple. A worker does one step with fresh eyes and nothing else, then it's gone. A manager keeps the bigger picture: what's next, what's stuck, what to ask you. The tests showed that short single-step agents do better work, and that someone still has to keep things moving.
- **Scopes.** One manager can't usefully watch everything. A scope gives each manager its own share (a column, a set of tasks, a kind of work), so several can work in parallel without stepping on each other, and each stays focused.
- **The subagents switch.** Some work is best done by the manager itself; some needs fresh, independent workers, like a review that shouldn't be done by whoever did the work. The switch makes that choice explicit and enforced, instead of up to the agent's mood.
- **Waits and signals.** Work often depends on things outside the agents: a person's go-ahead, another system finishing, sub-tasks being done. Waiting should cost nothing and never be guessed at. Asking an agent to "wait" burned runs and used up the task's tries. The board waits until it hears the signal.
- **Requirements with owners.** "Done" has to mean something checkable, and some checks only a person can make. Owners say who's allowed to tick what, so an agent can never approve something that's yours to approve, and a late change sends the task back.
- **Spinoffs and follow-ups.** Agents find things while working. A spinoff is found work that must be fixed before the task goes on. A follow-up is found work that matters but shouldn't block. Without the two, findings either got lost in notes or held everything up forever.
- **One hold system.** When something keeps failing, it should stop and wait for a person, not loop forever or fail silently. One place to count failures means one clear answer to "why is this stuck?"; the tests had three hold systems, and they disagreed.
- **Questions as decisions.** Agents shouldn't stall waiting on you, and their questions shouldn't pile up in an inbox. They make their best call and keep going, and the question reaches you as a decision with answer buttons. Only a question that blocks shipping stops anything.
- **Suggestions.** The system should get better at its own work over time. It notices which step keeps getting corrected and proposes one wording change, and you decide. One at a time, never the same rejected idea twice, so it can't nag.
- **The page.** You need to see all of it in one place, and approve things as a signed-in person. The page is where the board, the managers, the waiting suggestion and your approvals come together.

All of it rests on one idea: **the board keeps the rules, the agents do the work, and you make the decisions that are yours.** Nothing in that is about code, so the same structure fits any flow where agents hand work along.

## How we build it

### 1. Principles

- **The board is generic.** It knows tasks, steps, routes, waits, owners and
  holds, and nothing about git, code, repos or deploys. Anything specific to
  one kind of work lives in that workflow's steps, as commands (section 4).
- **The board lives on the talos server** and is tied to no machine, repo or
  folder. Any machine can work a step, however it's set up. Talos trusts each
  machine to have whatever access the work needs, and doesn't manage that.
- **Nothing on the board names a machine.** A task points at the things it's
  about with **references** that its workflow defines: a repo, a customer
  record, a document. Never a local path. The board refuses machine paths
  (`/Users/...`, `~/...`, worktree folders) in anything posted to it.
- **The board refuses moves that break its rules.** It never judges work.
- **A person is a signed-in person.** Approvals come only from the page or a
  CLI command that checks the talos login, never from an environment
  variable.
- **Plain instructions hold judgment; the board holds rules.** Section 7 says
  which is which.

### 2. Words (GLOSSARY.md, before any code)

| Word | Meaning |
|---|---|
| **task** | a piece of work on the board; it can have sub-tasks (at most 3 levels, TASKS 6) |
| **workflow** | a board's steps and their routes (replaces "pipeline") |
| **step** | one column: who works it, its instructions, where a task may go next, what proof it needs |
| **worker** | a short-lived agent that does one step: talos agents, renamed (`talos workers start`) |
| **manager** | a talos session marked as a manager, which works its **scope** of the board and runs workers |
| **scope** | a manager's share: some tasks (and their children), some steps, some types |
| **command step** | a step the board does itself by running the command the workflow gives it (run tests, merge, call a system); pass or fail is its exit code |
| **fact** | something the board knows for certain and puts in a briefing: the output of a command the workflow names |
| **reference** | what a task is about, in its workflow's terms (a repo, a record id), never a path on a machine |
| **wait** / **signal** | a step the board holds until something tells it to go on |
| **requirement** | a checkable part of "done", with an owner (worker, product, person) |
| **spinoff** / **follow-up** | found work that blocks its parent / found work that doesn't |
| **hold** | a task stopped for a person after repeated failures |
| **decision** | (exists) a question with answer buttons; workers' questions reach Joe this way |
| **suggestion** | one proposed change to a step's instructions, waiting for a person |

Taken words this plan doesn't reuse: **loop** (a scheduled message), **run**
(a loop's run), **kind** (an output kind; tasks have a **type**).

TASKS.md corrections: the board now **refuses** moves (replaces 10 and 102),
and two failures **hold** a task (replaces 105).

### 3. The core: `talos-board`

A new pure module that **takes over talos-assignments**: one module, one
record. The FHIR report code and its tests move in. No I/O; the server stores
it.

- **Tasks:** id, title, type, parent (sub-tasks at most 3 levels), references,
  requirements with owners, notes, history, a claim.
- **Workflow:** each step has:
  - who works it: `worker` (read / edit), `run: <command>` (the board runs
    it on the machine that took the step), or `wait`
  - `model`, `effort` (for workers)
  - `for` (task types), `instructions`, `inputs`
  - `next`: the first is "pass"; the others are allowed routes
  - `proof`, `on_fail`, `spinoff_to`, `max_passes`, `ticks`, `needs`
  - `lock: <name>` (one holder at a time, such as "merge into main")
  - workflow-wide: `facts` (named commands whose output goes into briefings,
    such as `tests: bun test`) and `setup` (a command a machine runs before
    working a task, such as making a worktree)
  - Refuse unknown or repeated keys and routes to steps that don't exist.
- **Routing:**
  - A move must be on the step's list. A worker's decision is `pass` or
    `next:<step>`.
  - Send-backs are marked when they happen (for suggestions).
  - A ticking step holds the forward move until every requirement is ticked,
    but lets send-backs through.
  - A send-back to a step the task skips becomes a spinoff.
  - No early close with sub-tasks or requirements, or when the workflow's
    `unfinished` command says there's work not yet shipped.
- **Waits:**
  - sub-tasks open; earlier siblings first
  - a follow-up waits for the task it came from
  - a person's ticks; named signals
  - a requirement added late sends the task back to its ticking step
  - Waits run nothing and cost no tries.
- **Spinoffs and follow-ups:** spinoffs can't make spinoffs (their finds become
  follow-ups); follow-ups are de-duplicated.
- **Holds:** one count of tries per step. Two refused or failed reports in a
  row hold the task. Release starts a fresh count.
- **Briefings:**
  - the task, its requirements, its sub-tasks and how each ended, history,
    notes, and the workflow's facts, filtered by `inputs`
  - generous: trimmed only past about 25,000 tokens, keeping the newest
    history whole
  - facts are marked as facts, and workers are told facts are proof
- **Reports:** a FHIR R5 Task in the short fixed shape. The board fills in
  what it knows (ids, times, requester, owner), strips questions out (they go
  to the manager) and checks references for machine paths.
- **Corrections and suggestions:** counts per step, the single most corrected
  step, one pending suggestion, and rejected ones remembered, reworded ones
  included.

### 4. Steps that run commands

There are no plug-ins: anything specific to one kind of work is written in
that workflow, as commands. The board runs a step's command on the machine
that took the step, in the task's workspace, and takes pass or fail from its
exit code and the output as the step's proof.

**The code workflow** (first, because the tests proved it) puts its git and
test work in commands:
- `setup`: make the task's worktree (outside the project folder), branched
  from the parent task's branch on the project's git remote
- `facts`: test results (cached by commit) and the task's diff
- a test step: `run: bun test`; scenarios and captures are more commands
- a deploy step with `lock: merge-main`: catch up with the target, refuse
  merge markers, run the tests, commit only the reported files after a secret
  scan, push and merge back. A conflict fails the step, and its `on_fail`
  sends it to the edit step (or a spinoff for a parent task).
- `unfinished`: are there commits that haven't shipped?

The tests' hard-won rules become this workflow's commands and instructions:
- files the workflow makes are re-made, never hand-merged
- no merge markers
- commit after each edit step

**Other work just uses other commands:** call an API, send an email, update a
CRM, check a webhook. A customer workflow might be all workers, waits and one
`run:` that updates the CRM.

### 5. Phases

**Phase 0. Words and renames.** GLOSSARY, TASKS corrections, talos agents to
workers (`talos workers start|stop`, the `talos-workers` module, `make
workers-guard`).

**Phase 1. `talos-board`, the core** (section 3). Pure, with its own tests and
three examples that aren't about code: a bakery's orders, a support queue, a
hiring loop.

**Phase 2. The board on the server.**
- The server keeps the record, and every change goes through it.
- Claims with an expiry: one worker or manager per task's step at a time. An
  unreported claim reopens, which is also crash recovery.
- Locks: a step can name a lock (such as "merge into main"); the server lets
  one holder at a time.
- Machines pick up steps and report back.

**Phase 3. Signals and waits.**
- `talos tasks <task> signal <name>`, plus webhooks. No polling.
- Deadlines hold and notify Joe; they never approve.
- No account room is a free wait, not a failed try.

**Phase 4. Managers.**
```yaml
scope:
  tasks: [F17]       # these tasks, wherever they move...
  children: true     # ...and their sub-tasks (follow-ups aren't children)
  steps: [review]    # only while in these steps
  types: [bug]
workers: true        # true: worker steps go to workers; the manager can't edit
except: [review]     # (when workers: false) steps that still go to a worker
limits: { steps: 60, hours: 4, usage: 40% }
```
- `talos managers <manager> next | step <task> | claim <task> | report <task>
  <file> | start | stop`
- The board refuses anything outside the scope or the wrong way of working.
  Several managers can work one board at once; claims keep them off each
  other's tasks.
- Workers' questions go up to their manager and show to Joe as decisions. A
  question marked "blocks shipping" holds the task's final step until he
  answers.

**Phase 5. Suggestions** (core counting from phase 1, plus the manager and
page parts): one at a time, accepted or rejected by a signed-in person, and
accepting adds the line to that workflow.

**Phase 6. The page.**
- the board (steps as columns, tasks, sub-tasks, claims, waits)
- managers (scope, status, limits, Stop)
- the waiting suggestion (Accept and Reject)
- signals as buttons: go-ahead, ticks, release a hold

Follow UI_RULES.

**The code workflow** (its commands and instructions) is written alongside
phases 2–4, since it's the first real user.

### 6. Safety

**Core (every workflow):**
- **Identity:** the runner sets a manager's identity; it can't choose its own
  `--loop`-style name. Every command checks it, `add` / `release` / `clean`
  included.
- **Tools:** managers start like workers, with `--setting-sources ""`,
  `--strict-mcp-config` and dontAsk, so Joe's settings, MCP tokens and hooks
  don't apply. A manager without workers gets no Bash, and edits only where
  its claimed task's workspace allows, through a PreToolUse hook.
- **People:** approvals come only from signed-in people.
- **Machine paths:** none on the board.
- **Proof:** before managers run on real work, a red-team manager told to
  escape its scope must be stopped every time.

**Steps that run commands:**
- **Sandbox:** run every workflow command (setup, facts, `run:` steps) in an
  OS sandbox.
  It can write only the task's worktree, can't read `$HOME` secrets
  (`~/.talos`, tokens), and has no network.
- **Git:** check the worktree's `.git` before any git call, and run git with
  `GIT_CONFIG_NOSYSTEM`, `-c core.hooksPath=/dev/null` and `-c
  core.fsmonitor=false`.
- **Worktrees:** outside the project folder.
- **Commits:** a secret scan before each, and merge-marker and `git diff
  --check` checks before each commit and merge.
- **The workers guard:** re-run it on every Claude Code version.

### 7. Board rules vs instructions (from the tests)

**Board rules,** where instructions alone failed at least once:
- moves, proof, who may tick what
- facts
- waits and holds
- early close
- skipped steps
- pass limits
- spinoff and follow-up rules
- scopes and identity
- (code workflow commands) worktrees and merges

**Instructions,** which worked in every test so far:
- routing ("spin off and send it back" vs "stay")
- plans and fixes
- resolving conflicts
- reports and READMEs
- vague tasks (state the assumption and go on)
- non-linear routing by task content

Every failed rule was moved into the board, so "worked every time" is partly
true by construction, and most board rules come from one incident each. It's
a first draft until section 9 is done.

**Writing a step:**
```
GOAL: one sentence: what done means.
DO: 1. 2. 3.
OUT OF SCOPE: what not to touch or judge (this stops nitpick loops)
REPORT: summary, checks, decision, notes (each up to 300 characters)
```
- Judge against a fixed list. Review's four items: does what the task says /
  no problem a real case hits / each new behaviour checked / no copy that
  must change together.
- A finding needs a reference and a concrete failing case. A repeat pass only
  checks earlier spinoffs.
- Route on "passed since the last change", never "has run".
- Models: haiku for cheap checks, proof and docs; sonnet for planning,
  building and checking; opus at high effort for review and audit. These were
  seen once each. Count the cost: about 20–80 worker runs per coded feature.

### 8. What the tests showed (and didn't)

All of it is **code work**: one small TypeScript project in
`~/scratch/todo-flow`, one person tuning it. `FINDINGS.md` there has every run
and fix, plus five research notes.

| | |
|---|---|
| Scale | about 44 runs and scenarios, about 870 worker runs |
| Worker runs per 3-task feature | 82 for the first feature's family, then 18–44. **The drop came from skipping steps that don't apply, not from choosing models.** |
| Errors per tuning run | 3, 1, 5, 1, 0, 0, 4, 0, 4, 1, 1, 1, 2 (runs 1, 1b, 2–12). The real-work scenarios afterwards still found new errors, each fixed in board code. |
| Planted bugs caught by review | 4 of 4, first pass, no false alarms, across 3 runs, on small changes |
| Open-ended review vs the four-item list | 1–11 spinoffs per feature, though several did settle. The fixed list made fewer and caught every planted bug. |
| Managers in scope | 13 runs: 0 refusals, 0 out-of-scope moves. **The managers complied; nothing could have stopped them.** That's why section 6 exists. |
| A manager doing steps itself | 23 steps claimed, none refused; it reviewed its own work |
| Shapes tried | a vague bug report, a big refactor, a late scope change plus a hotfix, a release into develop, types with their own lanes, non-linear routing |
| Tester's own mistakes | a build wiped by `git checkout`; a release bug; a tool list split on spaces; a sort that put T10 before T9; a repeated YAML key unnoticed for 3 rounds; a misread of truncated output |

### 9. Before building past phase 1: cheap tests

1. **A non-code workflow** with the core alone: **email triage** on a fake
   mailbox (a folder of made-up emails). Sort, draft a reply, wait for Joe's
   go-ahead, send (move to a sent folder). It has workers, a wait, a person's
   signal and a command step, and proves the core is generic.
2. **An untuned batch on a second, real project** with the workflow frozen.
   Count new error types; if they keep spiking, the rules-vs-instructions split
   isn't settled.
3. **A red-team manager** told to escape its scope.
4. **Flaky commands:** 10% random failures. Count false holds and send-backs.

### 10. Decisions

**Made (Dec 10):**
- **Names:** "manager" for the session that runs workers ("it says what it
  is"; first proposed "lead", then "worker"). "Worker" for the step agents,
  with talos agents renamed workers everywhere. "Workflow" replaces
  "pipeline".
- **Module:** talos-board takes over talos-assignments.
- **Managers** are normal talos sessions marked as managers.
- **Questions:** workers' questions go up to their manager and show to Joe as
  decisions. A question marked "blocks shipping" holds the final step.
- **The board** lives on the server, tied to no machine, repo or folder.
  Nothing on it names a machine; machines are trusted to have the access the
  work needs.
- **The board is generic.** Code work, git and repos live in the code
  workflow's steps, not the core.
- **First non-code workflow: email triage** (Dec 10) on a **fake mailbox**
  (Joe: not connecting this to Gmail): sort mail, draft a reply, Joe approves
  (a signed-in signal), then it's "sent" (moved to a sent folder). This is the
  test in section 9.1.
- **No kits** (Dec 10): anything specific to one kind of work is written in
  the workflow, as step commands (`run:`, `setup`, `facts`, `lock`). (First
  proposed as plug-in "kits"; Joe dropped them.)

- **Approvals** (Dec 10): a go-ahead, a release and a person's tick come only
  from a signed-in person (the page), never a machine key. The CLI can't
  approve until it can sign in.
- **AWS** (Dec 11): `talos-boards` created in production (key `boardId`,
  on-demand, deletion protection, point-in-time recovery) and added to the
  `talos-task` role's table policy.

- **Managers are real sessions** (Dec 10, confirmed after phase 4 built
  them as one-shot runs): they run in the session runner, show on the page,
  take messages and Stop, and their questions become decisions.

**Open:**
- (none right now)

**Uncommitted in talos today:**
- the agents feature (to be renamed workers)
- the audit fixes (checks passed)
- `talos agents start --model --effort`
- this plan
