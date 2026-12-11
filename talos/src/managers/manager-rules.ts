// What a manager's Claude Code may use, and what it's told, all pure: its
// tools for its way of working, the hook's answer for each tool call, and its
// first message.
import { join } from "node:path";
import { ENV_KEYS, type ManagerScope, type ManagerSettings } from "talos-shared";
import { isInsideFolder } from "../boards";
import { cliError } from "../cli";
import type { Command } from "../commands";
import type { WorkerTools } from "../talos-workers";
import { AGENT_TOOLS, DEFAULT_PROMPT, DENIED_SESSION_TOOLS, EDIT_TOOLS, HOW_WITHOUT_WORKERS, HOW_WITH_WORKERS, LOOK_TOOLS, MANAGER_ACTIONS, SESSION_TOOL_PREFIX, SUGGESTION_FILE, TUNE_ENDING, reportFileName } from "./constants";

// untilIso: when the board's claim runs out; its edits stop then too.
export type Claim = { path: string; can: "read" | "edit"; untilIso: string };

// The commands a manager's own talos runs: its actions, as itself, and the hook.
export const isManagersOwnCommand = (command: Command, managerName: string): boolean => {
  if (command.name === "managers-hook") return true;
  const isAction = (MANAGER_ACTIONS as readonly string[]).some((action) => command.name === `managers-${action}`);
  return isAction && "managerName" in command && command.managerName === managerName;
};

// A manager talos started runs only its own commands, as itself, whatever
// its Claude Code types: never another manager's, a board's or this machine's.
export const refuseForManager = (command: Command, env: Record<string, string | undefined>): void => {
  if (env[ENV_KEYS.managerToken] === undefined) return;
  const managerName = env[ENV_KEYS.managerName] ?? "";
  if (!isManagersOwnCommand(command, managerName)) throw cliError(`a manager runs only its own commands: talos managers ${managerName} ${MANAGER_ACTIONS.join("|")}`);
};

// Bash only for its own talos managers commands. Edit only without workers;
// Write for its suggestion file too. The hook keeps both in the claimed
// task's folder (or on that one file).
export const managerTools = (name: string, workers: boolean): WorkerTools => {
  const bashRule = `Bash(talos managers ${name}:*)`;
  const tools = workers ? ["Bash", ...LOOK_TOOLS, "Write"] : ["Bash", ...LOOK_TOOLS, ...EDIT_TOOLS];
  return { tools, allowedTools: workers ? [bashRule, "Write"] : [bashRule, ...EDIT_TOOLS] };
};

const quoteForShell = (part: string): string => `'${part.replaceAll("'", "'\\''")}'`;

// Claude Code lets a call go on when its hook fails, unless it exits 2.
const HOOK_FAILED = `|| { echo "talos manager hook failed" >&2; exit 2; }`;

// Its Claude Code settings: every tool call goes past talos's hook first, and
// Claude Code's own agents are denied.
export const managerSettings = (hookCommandLine: string[]): Record<string, unknown> => ({
  hooks: { PreToolUse: [{ matcher: "*", hooks: [{ type: "command", command: `${hookCommandLine.map(quoteForShell).join(" ")} ${HOOK_FAILED}` }] }] },
  permissions: { deny: [...AGENT_TOOLS] },
});

// Its scope in words, for its prompt and `talos managers`.
export const scopeInWords = ({ tasks, children, steps, types }: ManagerScope): string => {
  const parts = [
    ...(tasks !== undefined ? [`tasks ${tasks.join(", ")}${children === true ? " and their sub-tasks (follow-ups aren't sub-tasks)" : ""}`] : []),
    ...(steps !== undefined ? [`only while at ${steps.join(" or ")}`] : []),
    ...(types !== undefined ? [`only of type ${types.join(" or ")}`] : []),
  ];
  return parts.length === 0 ? "the whole board" : parts.join(", ");
};

const fill = (template: string, values: Record<string, string>): string => Object.entries(values).reduce((text, [key, value]) => text.replaceAll(`{${key}}`, value), template);

export const managerPrompt = (settings: ManagerSettings): string => {
  const except = settings.except.length === 0 ? "" : `, and ${settings.except.join(", ")}, which always go to a worker so they're done independently`;
  const how = fill(settings.workers ? HOW_WITH_WORKERS : HOW_WITHOUT_WORKERS, { name: settings.name, except });
  const values = { name: settings.name, board: settings.board, scope: scopeInWords(settings.scope), how };
  return `${fill(settings.prompt ?? DEFAULT_PROMPT, values)}\n\n${fill(TUNE_ENDING, values)}`;
};

// What Claude Code asks the hook about, with each path already resolved to
// where it really is (links followed).
export type ToolCall = { tool: string; command?: string; realPath?: string };

const SAFE_WORD = /^[A-Za-z0-9._\-/@+,:=]+$/;

// Exactly `talos managers <name> <action> ...`, each word plain: no other
// command, no second command after it, no redirection, no variables, and no
// flag but --json (--confirm-edit would let its workers edit anywhere).
const isOwnCommandLine = (command: string, name: string): boolean => {
  const words = command.trim().split(/ +/);
  const [program, group, named, action, ...rest] = words;
  const isAction = (MANAGER_ACTIONS as readonly string[]).includes(action ?? "");
  const hasOtherFlag = rest.some((word) => word.startsWith("-") && word !== "--json");
  return program === "talos" && group === "managers" && named === name && isAction && rest.length <= 3 && !hasOtherFlag && words.every((word) => SAFE_WORD.test(word));
};

// Null lets the call go on (Claude Code's own rules still apply); a reason
// denies it. Anything not named here is denied. folder: the one it was
// started in, where its suggestion file goes. A claim past its time gives nothing.
export const decideToolCall = (call: ToolCall, name: string, claims: Record<string, Claim>, folder: string, nowMs: number): string | null => {
  if ((AGENT_TOOLS as readonly string[]).includes(call.tool)) return "a manager doesn't start agents: its steps go through talos managers commands";
  if ((LOOK_TOOLS as readonly string[]).includes(call.tool)) return null;
  const isSessionTool = call.tool.startsWith(SESSION_TOOL_PREFIX) && !(DENIED_SESSION_TOOLS as readonly string[]).includes(call.tool);
  if (isSessionTool) return null;
  if (call.tool === "Bash") return isOwnCommandLine(call.command ?? "", name) ? null : `a manager runs only its own commands, one at a time, as plain words: talos managers ${name} ${MANAGER_ACTIONS.join("|")} ...`;
  const isEdit = (EDIT_TOOLS as readonly string[]).includes(call.tool) || call.tool === "NotebookEdit" || call.tool === "MultiEdit";
  if (!isEdit) return `${call.tool} isn't one of a manager's tools`;
  const path = call.realPath;
  if (path === undefined) return "that edit doesn't say which file";
  const isSuggestionFile = call.tool === "Write" && path === join(folder, SUGGESTION_FILE);
  const liveClaims = Object.entries(claims).filter(([, claim]) => Date.parse(claim.untilIso) > nowMs);
  const isAllowed = isSuggestionFile || liveClaims.some(([taskId, claim]) => (claim.can === "edit" && isInsideFolder(claim.path, path)) || path === join(claim.path, reportFileName(taskId)));
  return isAllowed ? null : `a manager edits only inside the folder of a task it has claimed (on a read step, only its report file), and writes only its ${SUGGESTION_FILE}`;
};
