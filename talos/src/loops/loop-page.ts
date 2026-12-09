// Loops on the page: what talos tells it about each one, and the changes it
// asks for. A change is checked as the talos command's are, and the session
// runner reads it at its next check.
import { LIMITS, type LoopChange, type LoopShown } from "talos-shared";
import { PAGE_FILE_REFUSALS, readPageFile } from "../subfolders";
import { hasLoopEnded, nextRunMs, ranRunCount, type LoopRun } from "../talos-loops";
import { loopSessionIds, readHistory, readLoop, saveLoop } from "./loop-files";
import { loopProblem, toSharedRun, type Loop } from "./loop";

const showMessage = (message: Loop["message"]): LoopShown["message"] => {
  if ("file" in message || message.text.length <= LIMITS.maxLoopTextLength) return message;
  return { text: message.text.slice(0, LIMITS.maxLoopTextLength), isCut: true };
};

export const showLoop = (loop: Loop, history: readonly LoopRun[], nowMs: number): LoopShown => ({
  message: showMessage(loop.message),
  schedule: loop.schedule,
  limit: loop.limit,
  startedAtMs: loop.startedAtMs,
  sentRuns: ranRunCount(loop, history),
  hasEnded: hasLoopEnded(loop, history),
  nextRunMs: nextRunMs(loop, history, nowMs),
  recentRuns: history.slice(-LIMITS.maxLoopRunsShown).map(toSharedRun),
});

// Every loop that can be read, by session. One that can't is left out, so it
// doesn't hide the rest: the session runner already logs it at each check.
export const readShownLoops = async (nowMs: number): Promise<Record<string, LoopShown>> => {
  const shown = await Promise.allSettled(
    (await loopSessionIds()).map(async (sessionId) => {
      const loop = await readLoop(sessionId);
      return loop && ([sessionId, showLoop(loop, await readHistory(sessionId), nowMs)] as const);
    }),
  );
  return Object.fromEntries(shown.flatMap((result) => (result.status === "fulfilled" && result.value ? [result.value] : [])));
};

// The loop after a change, or why it can't be made.
export const applyLoopChange = (current: Loop | null, sessionId: string, change: LoopChange, nowMs: number): Loop | { problem: string } => {
  const { action, message: asked, schedule, limit } = change;
  if (action === "start" && current) return { problem: "That session already has a loop" };
  if (action !== "start" && !current) return { problem: "That session has no loop" };
  const message = asked && "file" in asked ? { file: asked.file, isFromPage: true as const } : (asked ?? current?.message);
  if (!message) return { problem: "the loop's message is empty" };
  const startedAtMs = action === "edit" && current ? current.startedAtMs : nowMs;
  const loop = { sessionId, message, schedule, limit, startedAtMs };
  const problem = loopProblem(loop);
  return problem ? { problem } : loop;
};

// Null once it's saved, or why it wasn't.
export const changeLoopFromPage = async (sessionId: string, change: LoopChange): Promise<string | null> => {
  if (change.message && "file" in change.message) {
    const read = await readPageFile(change.message.file);
    if ("problem" in read) return PAGE_FILE_REFUSALS[read.problem];
  }
  const loop = applyLoopChange(await readLoop(sessionId), sessionId, change, Date.now());
  if ("problem" in loop) return loop.problem;
  await saveLoop(loop);
  return null;
};
