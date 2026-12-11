import { DEFAULT_SETTINGS } from "./constants";
import type { RunWorkerInput } from "./shapes";

// Claude Code's arguments for a worker: one message, run to the end, no
// questions. --restricted keeps the file tools inside the folder (absolute
// paths, ../ and links out are refused) and ignores the user's and the
// folder's own settings; --setting-sources "" and --strict-mcp-config drop the
// rest of what the machine would add. dontAsk turns down anything not allowed.
export const workerArgs = ({ set, settings, model, effort }: Pick<RunWorkerInput, "set" | "settings" | "model" | "effort">): string[] => {
  const allowedArgs = set.allowedTools.length > 0 ? ["--allowedTools", set.allowedTools.join(",")] : [];
  const modelArgs = model ? ["--model", model] : [];
  const effortArgs = effort ? ["--effort", effort] : [];
  return [
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    "--no-session-persistence",
    "--setting-sources",
    "",
    "--strict-mcp-config",
    "--restricted",
    "--permission-mode",
    "dontAsk",
    "--permission-prompts",
    "none",
    "--tools",
    set.tools.join(","),
    ...allowedArgs,
    "--settings",
    JSON.stringify({ ...DEFAULT_SETTINGS, ...settings }),
    ...modelArgs,
    ...effortArgs,
  ];
};
