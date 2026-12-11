// What a worker hands back: the report a caller reads (--json, or the reply
// on stdout and one line on stderr), and its line in the ended list.
import type { WorkerCause, WorkerOutcome, TurnedDown } from "../talos-workers";
import { TURNED_DOWN_INPUT_CHARS, type PermissionSet } from "./constants";
import type { EndedWorker, NotStartedCause } from "./history";
import type { FromSession } from "./slots";

export type WorkerReport = {
  id: string;
  name: string;
  folder: string;
  can: PermissionSet;
  toolsOffered: string[];
  account: string | null;
  model?: string;
  effort?: string;
  outcome: WorkerOutcome;
  cause?: WorkerCause | NotStartedCause;
  reply: string;
  turnedDown: TurnedDown[];
  seconds: number;
  fromSession?: FromSession;
};

// The --json answer, in this order, each input cut short.
export const reportJson = (report: WorkerReport): WorkerReport => ({
  id: report.id,
  name: report.name,
  folder: report.folder,
  can: report.can,
  toolsOffered: report.toolsOffered,
  account: report.account,
  ...(report.model && { model: report.model }),
  ...(report.effort && { effort: report.effort }),
  outcome: report.outcome,
  ...(report.cause && { cause: report.cause }),
  reply: report.reply,
  turnedDown: report.turnedDown.map(({ tool, input, reason }) => ({ tool, input: input.slice(0, TURNED_DOWN_INPUT_CHARS), reason })),
  seconds: report.seconds,
  ...(report.fromSession && { fromSession: report.fromSession }),
});

const OUTCOME_TEXT: Record<WorkerOutcome, string> = { finished: "finished", stopped: "stopped", "not-started": "didn't start" };
const CAUSE_TEXT: Record<WorkerCause | NotStartedCause, string> = {
  timeout: "its time ran out",
  limit: "its account reached a usage limit",
  login: "its login was refused",
  crash: "Claude Code failed",
  killed: "it was stopped",
  "no-claude": "this machine hasn't the Claude Code version talos runs",
  busy: "4 workers are running already (talos workers)",
  "no-room": "no account has room (talos accounts)",
  folder: "its folder isn't allowed (talos folders)",
};
const TURNED_DOWN_SHOWN_CHARS = 60;

// One line for stderr. note: why it didn't start, when talos knows more.
export const summaryLine = (report: WorkerReport, note?: string): string => {
  const { name, outcome, cause, seconds, account, turnedDown, can } = report;
  const why = note ?? (cause && CAUSE_TEXT[cause]);
  const turnedDownText = turnedDown.map(({ tool, input }) => (input ? `${tool} ${input.replace(/\s+/g, " ").slice(0, TURNED_DOWN_SHOWN_CHARS)}` : tool)).join(", ");
  const parts = [
    `talos: worker ${name} ${OUTCOME_TEXT[outcome]}${why ? `: ${why}` : ""}`,
    ...(outcome === "not-started" ? [] : [`${Math.round(seconds)}s`, `on ${account ?? "this machine's own login"}`]),
    ...(turnedDown.length > 0 ? [`turned down ${turnedDown.length}: ${turnedDownText}`] : []),
    ...(outcome === "stopped" && can === "edit" ? ["it may have left half-done changes"] : []),
  ];
  return parts.join("; ");
};

export const endedLine = (report: WorkerReport, startedAtMs: number, endedAtMs: number): EndedWorker => ({
  id: report.id,
  name: report.name,
  folder: report.folder,
  can: report.can,
  tools: report.toolsOffered,
  account: report.account,
  ...(report.model && { model: report.model }),
  ...(report.effort && { effort: report.effort }),
  startedAt: new Date(startedAtMs).toISOString(),
  endedAt: new Date(endedAtMs).toISOString(),
  outcome: report.outcome,
  ...(report.cause && { cause: report.cause }),
  turnedDown: report.turnedDown.length,
  ...(report.fromSession && { fromSession: report.fromSession }),
});
