// Runs inside the session runner: talos-loops checks the loops, and a run
// sends its session the loop's message.
import type { Logger, LoopMessage } from "talos-shared";
import { readPageFile } from "../subfolders";
import { checkLoops as checkKeptLoops, repeatChecks, type LoopReport, type Readiness, type RunResult } from "../talos-loops";
import type { SessionsConnection, SessionSummary } from "../talos-sessions";
import { loopStore, removeAllLoops } from "./loop-files";

// Free means no turn running, no question open and no message waiting.
const isFree = (session: SessionSummary): boolean => session.state === "idle" && !session.handoff && (session.waitingMessages ?? []).length === 0;

const readinessOf = (running: readonly SessionSummary[], sessionId: string): Readiness => {
  const session = running.find((candidate) => candidate.sessionId === sessionId);
  if (!session) return "gone";
  return isFree(session) ? "ready" : "busy";
};

// The text to send: the loop's own, or its file's as it is now. Null when the
// file can't give any.
const messageText = async (message: LoopMessage, log: Logger): Promise<string | null> => {
  if ("text" in message) return message.text;
  if (message.isFromPage) {
    const read = await readPageFile(message.file);
    if ("text" in read) return read.text;
    log.warn(`loops: skipped a run: couldn't use ${message.file}, chosen on the page: ${read.problem}`);
    return null;
  }
  const text = await Bun.file(message.file).text().catch((error: unknown) => {
    log.warn(`loops: skipped a run: couldn't read ${message.file}: ${String(error)}`);
    return null;
  });
  if (text !== null && !text.trim()) log.warn(`loops: skipped a run: ${message.file} is empty`);
  return text?.trim() ? text : null;
};

// A file with nothing to send is an unreadable skip. A send the runner
// refuses (the session got busy) is a busy skip.
const sendMessage = async (sessions: SessionsConnection, sessionId: string, message: LoopMessage, log: Logger): Promise<RunResult> => {
  const text = await messageText(message, log);
  if (text === null) return "unreadable";
  return (await sessions.send(sessionId, text)).ok ? "ran" : "busy";
};

const logReport = (report: LoopReport, log: Logger): void => {
  if ("error" in report) return log.warn(`loops: ${String(report.error)}`);
  if ("isGone" in report) return log.event(`loops: ${report.name} ended, so its loop did too`);
  report.runs.forEach((run) => {
    if (run.outcome === "ended") log.event(`loops: ${report.name}'s loop reached its limit`);
    if (run.outcome === "skipped" && run.reason === "missed") log.warn(`loops: ${report.name}'s loop missed ${run.missedRuns} run(s) while the machine was off`);
  });
};

// A failing loop is logged, not thrown, so it can't stop the other loops or
// the session runner.
export const checkLoops = async (sessions: SessionsConnection, lastCheckMs: number, nowMs: number, log: Logger): Promise<void> => {
  try {
    const running = await sessions.sessions();
    const reports = await checkKeptLoops({
      store: loopStore,
      lastCheckMs,
      nowMs,
      canRun: (sessionId) => readinessOf(running, sessionId),
      run: (loop) => sendMessage(sessions, loop.name, loop.job, log),
    });
    reports.forEach((report) => logReport(report, log));
  } catch (error) {
    log.warn(`loops: couldn't check the loops: ${String(error)}`);
  }
};

export const runLoops = async (sessions: SessionsConnection, log: Logger): Promise<void> => {
  await removeAllLoops();
  repeatChecks({ check: (lastCheckMs, nowMs) => checkLoops(sessions, lastCheckMs, nowMs, log) });
};
