import { expect, test } from "bun:test";
import { NO_LANE } from "../lanes/lane";
import { NO_OUTPUTS, NO_PLACING } from "../lanes/outputs";
import { NO_REPLY } from "../runner/reply";
import { sendWhenSettled } from "../runner/session-state";
import { heldSessions, type HeldSession } from "../runner/store";

// Claude Code can exit just as a turn ends, before the runner sees it go. A
// waiting message that can't go in then must still be there, so the session's
// end gives it back to the page.
test("a waiting message that can't go in because Claude Code exited stays waiting", async () => {
  const child = Bun.spawn(["true"], { stdin: "pipe", stdout: "pipe", stderr: "pipe" });
  await child.exited;
  const message = { id: "m1", text: "hello", images: [] };
  const session: HeldSession = {
    summary: { sessionId: "exited", name: "exited", folderName: "work", path: "/tmp", state: "idle", isTurnOver: true, asks: {}, openOutputs: [] },
    child,
    queuedMessages: [message],
    entries: [],
    runningTools: new Map(),
    waitingPermissions: [],
    lane: NO_LANE,
    outputs: NO_OUTPUTS,
    nextPosition: 0,
    placing: NO_PLACING,
    heldAnswers: [],
    heldId: "held-1",
    link: { token: "t", isCheckedIn: true, secret: null, lastHeardAtMs: 0 },
    startedAtMs: 0,
    isTurnOver: true,
    isInterrupting: false,
    reply: NO_REPLY,
    handoff: null,
    isAutoHandoffPaused: false,
    hasConversation: false,
    freshTokens: null,
    contextAskedAtMs: 0,
    conversationId: "conversation-1",
    restartEnv: null,
    env: {},
    restartFallbackEnv: null,
    isStopping: false,
    locked: null,
  };
  heldSessions.set("exited", session);
  try {
    sendWhenSettled("exited");
    expect(heldSessions.get("exited")?.queuedMessages).toEqual([message]);
  } finally {
    heldSessions.delete("exited");
  }
});
