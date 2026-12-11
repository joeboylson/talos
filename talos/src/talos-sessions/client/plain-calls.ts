// The plain calls: how a program (talos, or an example) uses the session
// runner. Each call that can be turned down gives back a result; a malformed
// request, or a session runner that can't be reached or answers nonsense,
// throws, so neither is ever mistaken for a refusal.
import { readHandoffSettings, type HandoffSettings } from "../handoff-settings";
import type { SentImage, SessionSummary } from "../shapes";
import { readSessionList } from "../shapes";
import { parseJsonOrNull } from "../json";
import type { QuestionAnswer } from "../questions";
import { ensureRunnerRunning, followRunnerEvents, isRunnerRunning, postToRunner, runnerFetch } from "./runner-client";
import { RUNNER_ROUTES, readRefusal, sessionRoute, type LockedSession, type Refusal, type RunnerEvent } from "./runner-protocol";

export type Result = { ok: true } | ({ ok: false } & Refusal);

const readResult = async (response: Response): Promise<Result> => {
  if (response.ok) return { ok: true };
  const body = await response.text();
  const refusal = readRefusal(parseJsonOrNull(body));
  if (refusal) return { ok: false, ...refusal };
  throw new Error(`the session runner answered ${response.status}: ${body.slice(0, 200)}`);
};

export const connectToSessions = ({ home, runnerScript }: { home: string; runnerScript: string }) => {
  const post = (route: string, body: unknown) => postToRunner(home, route, body).then(readResult);

  // ended settles when the stream ends (the session runner stopped, or after
  // stop), and rejects only when it can't connect.
  const follow = (onEvent: (runnerEvent: RunnerEvent) => void) => {
    const controller = new AbortController();
    const ended = followRunnerEvents(home, onEvent, controller.signal).catch((error: unknown) => {
      if (!controller.signal.aborted) throw error;
    });
    return { stop: () => controller.abort(), ended };
  };

  // signal: gives up on a session runner that doesn't answer.
  const sessions = async (signal?: AbortSignal): Promise<SessionSummary[]> => {
    const response = await runnerFetch(home, RUNNER_ROUTES.sessions, { signal });
    const sent: unknown = response.ok ? await response.json() : null;
    const list = readSessionList(sent);
    // The reader leaves out a session it can't read (an older runner's has no
    // path), but a list with some missing can't say what's running.
    const isWhole = Array.isArray(sent) && list?.length === sent.length;
    if (!list || !isWhole) throw new Error(`the session runner sent an unreadable session list (${response.status})`);
    return list;
  };

  const handoffSettings = async (): Promise<HandoffSettings> => {
    const response = await runnerFetch(home, RUNNER_ROUTES.handoffSettings, {});
    const settings = response.ok ? readHandoffSettings(await response.json()) : null;
    if (!settings) throw new Error(`the session runner sent unreadable handoff settings (${response.status})`);
    return settings;
  };

  return {
    isRunning: () => isRunnerRunning(home),
    ensureRunning: () => ensureRunnerRunning(home, runnerScript),
    // env: extra environment for this session's Claude Code alone, like the
    // login it should run on.
    // sessionId: the caller's own key for the session (an identifier name, like
    // a UUID). name: any text to show for it (the id if none), which rename changes.
    // locked: a session that can do only what it's given (see LockedSession).
    start: (sessionId: string, folderName: string, path: string, { env, name = sessionId, locked }: { env?: Record<string, string>; name?: string; locked?: LockedSession } = {}) =>
      post(RUNNER_ROUTES.sessions, { sessionId, name, folderName, path, ...(env && { env }), ...(locked && { locked }) }),
    rename: (sessionId: string, name: string) => post(sessionRoute(sessionId, "rename"), { name }),
    // requestId: given back with the message if it's returned (message-returned).
    send: (sessionId: string, text: string, images: SentImage[] = [], requestId?: string) =>
      post(sessionRoute(sessionId, "send"), { text, images, ...(requestId && { requestId }) }),
    // Stops the running turn and sends this waiting message next (its id from
    // the session's waitingMessages). The others still wait.
    sendNow: (sessionId: string, messageId: string) => post(sessionRoute(sessionId, "send-now"), { messageId }),
    // Writes a note, clears the conversation and picks up from the note.
    handOff: (sessionId: string) => post(sessionRoute(sessionId, "hand-off"), {}),
    setHandoffSettings: (settings: HandoffSettings) => post(RUNNER_ROUTES.handoffSettings, settings),
    handoffSettings,
    interrupt: (sessionId: string) => post(sessionRoute(sessionId, "interrupt"), {}),
    // Answers a permission question the session waits on (its id from the
    // session's permissionAsks).
    answerPermission: (sessionId: string, toolUseId: string, isAllowed: boolean) =>
      post(sessionRoute(sessionId, "answer-permission"), { toolUseId, isAllowed }),
    // Answers Claude's own questions (a permission question that has questions),
    // one answer for each, in order. Saying no to them is answerPermission.
    answerQuestions: (sessionId: string, toolUseId: string, answers: QuestionAnswer[]) =>
      post(sessionRoute(sessionId, "answer-questions"), { toolUseId, answers }),
    // How long its replies may be, from its next check on (the program's levels, from 1).
    setReplyLevel: (sessionId: string, level: number) => post(sessionRoute(sessionId, "reply-level"), { level }),
    ask: (sessionId: string, kind: string) => post(sessionRoute(sessionId, "ask"), { kind }),
    answer: (sessionId: string, outputId: string, choice: number) => post(sessionRoute(sessionId, "answer"), { outputId, choice }),
    stop: (sessionId: string) => post(sessionRoute(sessionId, "stop"), {}),
    // Moves the session to a new Claude Code with this extra env (for example,
    // another login). The conversation carries on. Answers at once; the
    // restart happens when the current turn ends, with the last env asked for.
    restart: (sessionId: string, { env }: { env: Record<string, string> }) => post(sessionRoute(sessionId, "restart"), { env }),
    stopRunner: () => post(RUNNER_ROUTES.stop, {}),
    sessions,
    follow,
  };
};

export type SessionsConnection = ReturnType<typeof connectToSessions>;
