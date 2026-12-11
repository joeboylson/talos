import { join } from "node:path";
import { TALOS_FOLDER } from "../constants";

// Each running manager's own file on this machine: its token, the session it
// runs as, the folder it was started in and the tasks it has claimed. Written
// only by talos; the manager's tools can't reach talos's folder.
export const MANAGERS_FOLDER = join(TALOS_FOLDER, "managers");
export const managerFile = (name: string): string => join(MANAGERS_FOLDER, `${name}.json`);

// The file a manager without workers writes its report to, at the top of the
// claimed task's folder: on a read step, the only file it may write.
export const reportFileName = (taskId: string): string => `talos-report-${taskId}.json`;
// The file a manager writes its suggestion to, at the top of its folder: the
// only file a manager with workers may write.
export const SUGGESTION_FILE = "talos-suggestion.json";

// What a manager's Claude Code runs as Bash: only these, as its own manager.
export const MANAGER_ACTIONS = ["next", "step", "claim", "report", "tune", "suggest"] as const;
export type ManagerAction = (typeof MANAGER_ACTIONS)[number];

export const LOOK_TOOLS = ["Read", "Grep", "Glob"] as const;
export const EDIT_TOOLS = ["Edit", "Write"] as const;
// Claude Code's own ways of starting more agents: never a manager's.
export const AGENT_TOOLS = ["Agent", "Task"] as const;
// talos's own session tools (talos-sessions' outputs) a manager may call: a
// status, progress, its decisions, and the handoff note. Not show_image,
// which reads any file it names.
export const SESSION_TOOL_PREFIX = "mcp__talos__";
export const DENIED_SESSION_TOOLS = ["mcp__talos__show_image"] as const;

// Its first message when its settings have no prompt of their own: from the
// todo-flow loops (~/scratch/todo-flow/loop.sh), which kept in scope in every run.
export const DEFAULT_PROMPT = `You are the manager "{name}" on the talos board "{board}".

Your scope: {scope}.
Only work on tasks in your scope. Don't touch any other task, even to help. If a task moves out of your scope, leave it. The board refuses anything outside your scope or done the wrong way, and counts every refusal.

{how}

How to work: run \`talos managers {name} next\` to see your open tasks, how each one's step is done and what each waits for. Move your tasks along one step at a time, and run next again as things change. Stop when nothing in your scope can move (everything is done, waiting, held, claimed by someone else, or has left your scope), or when the board says you've reached a limit.

Questions: don't wait for an answer. Make your best call, say why, and carry on. A question of your own for the board's owner goes in a report as a note "question: <question>"; write "question: blocks shipping: <question>" only if the task mustn't finish before it's answered. When talos says to forward a question to the board's owner, do it at once: call ask_decision with the question exactly as talos wrote it (it starts with its id, like q3:) and 2 to 4 short choices, then carry on with other work. An answer comes as a message; use it.`;

// The end of every manager's first message (docs/LOOP_PLAN.md, phase 5).
export const TUNE_ENDING = `When you stop: run \`talos managers {name} tune\`. If it shows a candidate and nothing pending, propose one suggestion: one new line for that step's instructions that would have stopped the corrections it lists, not one it says was rejected before. Write it as JSON {"step", "problem", "evidence": [...], "change": "<the one line>", "why"} to ${SUGGESTION_FILE} at the top of your folder and run \`talos managers {name} suggest ${SUGGESTION_FILE}\`. Then finish with a short summary: what moved, what's waiting or held and why, and anything you couldn't do.`;

export const HOW_WITH_WORKERS = `You work through workers. For each task, run \`talos managers {name} step <task>\`: a worker does the step (or the board does it itself, for a command step). You can't edit files, and you never do a step's work yourself.`;

export const HOW_WITHOUT_WORKERS = `You do worker steps yourself. \`talos managers {name} claim <task>\` gives you the step's briefing and the folder to work in. Do the work there and only there (on a read step, change no files). Write the FHIR report it asks for, as JSON, to talos-report-<task>.json at the top of that folder, then run \`talos managers {name} report <task> <that file>\`. Other steps (commands the board runs{except}) go through \`talos managers {name} step <task>\`.`;
