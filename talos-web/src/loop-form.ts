// What the loop dialog's form holds, and the change it asks the machine for.
import type { LoopAction, LoopChange, LoopChangeMessage, LoopLimit, LoopRun, LoopShown } from "talos-shared";

export type MessageKind = "text" | "file";
export type LimitKind = "runs" | "until";
// until: as a datetime-local input has it, in the browser's own time.
export type LoopForm = { messageKind: MessageKind; text: string; file: string; schedule: string; limitKind: LimitKind; runs: string; until: string };

const NEW_LOOP: LoopForm = { messageKind: "text", text: "", file: "", schedule: "0 * * * *", limitKind: "runs", runs: "24", until: "" };

// 2026-11-24T14:30, the only form a datetime-local input takes.
export const toLocalInput = (ms: number): string => {
  const date = new Date(ms);
  const twoDigits = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${twoDigits(date.getMonth() + 1)}-${twoDigits(date.getDate())}T${twoDigits(date.getHours())}:${twoDigits(date.getMinutes())}`;
};

export const formFromLoop = (loop: LoopShown | undefined): LoopForm => {
  if (!loop) return NEW_LOOP;
  const { message, schedule, limit } = loop;
  const limitFields = "runs" in limit ? { limitKind: "runs" as const, runs: String(limit.runs) } : { limitKind: "until" as const, until: toLocalInput(limit.untilMs) };
  const messageFields = "text" in message ? { text: message.text } : { messageKind: "file" as const, file: message.file };
  return { ...NEW_LOOP, ...messageFields, schedule, ...limitFields };
};

// Saving a cut message would lose the rest of it.
export const canEditText = (loop: LoopShown | undefined): boolean => !loop || "file" in loop.message || !loop.message.isCut;

const messageFromForm = ({ messageKind, text, file }: LoopForm): LoopChangeMessage => (messageKind === "text" ? { text } : { file: file.trim() });
const isSameMessage = (first: LoopChangeMessage, second: LoopChangeMessage): boolean =>
  "text" in first ? "text" in second && first.text === second.text : "file" in second && first.file === second.file;

// An end that wasn't changed keeps its seconds, which the input doesn't show.
const limitFromForm = ({ limitKind, runs, until }: LoopForm, loop: LoopShown | undefined): LoopLimit | null => {
  if (limitKind === "runs") return /^\d+$/.test(runs) ? { runs: Number(runs) } : null;
  if (loop && "untilMs" in loop.limit && until === toLocalInput(loop.limit.untilMs)) return loop.limit;
  const untilMs = new Date(until).getTime();
  return Number.isNaN(untilMs) ? null : { untilMs };
};

// Null while the form isn't filled in. The machine checks the rest. Text
// or a path that's unchanged isn't sent, so a change made elsewhere meanwhile
// stays, and so does a file chosen on the machine.
export const changeFromForm = (action: LoopAction, form: LoopForm, loop: LoopShown | undefined): LoopChange | null => {
  const limit = limitFromForm(form, loop);
  const schedule = form.schedule.trim();
  const message = messageFromForm(form);
  const isMessageMissing = !("text" in message ? message.text : message.file).trim();
  if (!limit || !schedule || isMessageMissing) return null;
  const isUnchanged = loop !== undefined && isSameMessage(message, loop.message);
  return { action, ...(!isUnchanged && { message }), schedule, limit };
};

// Whether the machine now has the change: what was asked for, and, for a
// start or a restart, counted from a new time.
export const isChangeSaved = (change: LoopChange, before: LoopShown | undefined, now: LoopShown | undefined): boolean => {
  if (!now || (change.action !== "edit" && now.startedAtMs === before?.startedAtMs)) return false;
  const isMessageSaved = !change.message || isSameMessage(change.message, now.message);
  return isMessageSaved && now.schedule === change.schedule && JSON.stringify(now.limit) === JSON.stringify(change.limit);
};

// In the browser's own time, whatever the machine's is.
export const formatRunTime = (ms: number): string => new Date(ms).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export const runLabel = (run: LoopRun): string => {
  if (run.outcome === "sent") return "Sent";
  if (run.outcome === "ended") return "Ended";
  if (run.reason === "machine-off") return `Machine off (${run.missedRuns})`;
  return run.reason === "busy" ? "Busy" : "No file";
};
