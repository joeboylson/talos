// talos's loops, kept by talos-loops in ~/.talos/loops, one per session.
import type { LoopMessage } from "talos-shared";
import { openLoopStore, type Loop as StoredLoop, type LoopRun } from "../talos-loops";
import { claimTalosFolder } from "../talos-folder";
import { LOOPS_FOLDER } from "./constants";
import type { Loop } from "./loop";

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

const readMessage = (message: unknown): LoopMessage | null => {
  if (!isRecord(message)) return null;
  if (typeof message.text === "string") return { text: message.text };
  return typeof message.file === "string" ? { file: message.file, ...(message.isFromPage === true && { isFromPage: true as const }) } : null;
};

export const loopStore = openLoopStore({ folder: LOOPS_FOLDER, readJob: readMessage, beforeWrite: claimTalosFolder });

const fromStoredLoop = ({ name, job, ...timing }: StoredLoop<LoopMessage>): Loop => ({ sessionId: name, message: job, ...timing });
const toStoredLoop = ({ sessionId, message, ...timing }: Loop): StoredLoop<LoopMessage> => ({ name: sessionId, job: message, ...timing });

// No file means no loop. A file talos can't read throws, so a broken loop
// doesn't quietly stop running.
export const readLoop = async (sessionId: string): Promise<Loop | null> => {
  const stored = await loopStore.read(sessionId);
  return stored && fromStoredLoop(stored);
};

export const saveLoop = (loop: Loop): Promise<void> => loopStore.save(toStoredLoop(loop));
export const readHistory = (sessionId: string): Promise<LoopRun[]> => loopStore.readHistory(sessionId);
export const removeLoop = (sessionId: string): Promise<void> => loopStore.remove(sessionId);
export const loopSessionIds = (): Promise<string[]> => loopStore.names();

// All sessions end when the session runner stops, so their loops go too.
// Otherwise a new session with an old name would pick up the old loop.
export const removeAllLoops = (): Promise<void> => loopStore.removeAll();
