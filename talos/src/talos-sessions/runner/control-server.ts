// The control socket: the routes talos uses to start, drive, watch and stop
// sessions. Sessions aren't told it, but run as the same user, so they can
// reach it (see MODULES.md's known limit).
import { rm } from "node:fs/promises";
import type { BunRequest } from "bun";
import { isIdentifierName, isSessionNameText, readSentImages } from "../shapes";
import { RUNNER_ROUTES, encodeRunnerEvent, readLockedSession, readSessionEnv, sessionIdOf } from "../client/runner-protocol";
import { endSession, restartSession, startSession, waitForStart } from "./lifecycle";
import { noSuchSession } from "./refuse";
import { handOffSession, setHandoffSettings } from "./handoff";
import { setReplyLevel } from "./reply";
import { log, paths } from "./inputs";
import { sendToSession } from "./messages";
import { answerOutput, answerPermission, answerQuestions, askForOutput, interruptSession, sendWaitingNow } from "./session-state";
import { SESSION_LIMITS } from "../limits";
import { removeControlCharacters } from "../clean";
import { broadcastSessions, eventListeners, heldSessions, listSessions, runnerState, updateHeldSession } from "./store";

const streamOf = <T>(
  onStart: (controller: ReadableStreamDefaultController<T>) => void,
  onEnd: (controller: ReadableStreamDefaultController<T>) => void,
) => {
  let streamController: ReadableStreamDefaultController<T> | null = null;
  return new ReadableStream<T>({
    start: (controller) => {
      streamController = controller;
      onStart(controller);
    },
    cancel: () => {
      if (streamController) onEnd(streamController);
    },
  });
};

// Starts with the session list and every kept entry, so a talos that just
// (re)started has the whole picture.
const streamEvents = (): Response => {
  const stream = streamOf<string>(
    (controller) => {
      controller.enqueue(encodeRunnerEvent({ type: "sessions", sessions: listSessions() }));
      heldSessions.forEach(({ entries }, sessionId) =>
        controller.enqueue(encodeRunnerEvent({ type: "session-entries", sessionId, entries })),
      );
      eventListeners.add(controller);
    },
    (controller) => eventListeners.delete(controller),
  );
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson" } });
};

const readJson = async (request: Request): Promise<Record<string, unknown>> => {
  const body: unknown = await request.json().catch(() => null);
  return typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
};

// Control routes only act on a held session; a non-identifier name can't be one.
const heldSessionOf = (request: BunRequest) => {
  const sessionId = sessionIdOf(request);
  return isIdentifierName(sessionId) ? heldSessions.get(sessionId) : undefined;
};

// Answers once every session has exited, then leaves: the answer has to go out
// before the process does. No new session starts meanwhile: one whose folder is
// still being checked sees the stop before it spawns anything, so a check stuck
// on a bad disk doesn't hold this up.
let stopping: Promise<void> | null = null;
export const stopRunner = async (): Promise<Response> => {
  runnerState.isStopping = true;
  stopping ??= (async () => {
    log.event("runner: stopping, with every session it holds");
    await Promise.all([...heldSessions.values()].map(endSession));
    // The sockets and lock go only if they're still this runner's: a home
    // deleted and started again belongs to the new runner now.
    const { runnerSocket, linkSocket, runnerLock } = paths();
    const isOurs = await Bun.file(runnerLock).text().then((pid) => Number(pid) === process.pid, () => false);
    if (isOurs) await Promise.all([rm(runnerSocket, { force: true }), rm(linkSocket, { force: true }), rm(runnerLock, { force: true })]);
    setTimeout(() => process.exit(0), 50);
  })();
  await stopping;
  return new Response(null, { status: 204 });
};


// Event and output streams stay open for as long as someone listens, so the
// session runner turns off Bun's limit on quiet requests (0 = none). Bun's types don't
// allow that option alongside a file socket, though Bun itself does.
export const controlServeOptions = (runnerSocket: string) => ({
  unix: runnerSocket,
  idleTimeout: 0,
  // A route that fails (a full disk) says why, and the log keeps it, instead of
  // Bun's error page.
  error: (error: Error) => {
    log.warn(`runner: a request failed: ${error}`);
    return new Response(`the session runner failed: ${error.message}`, { status: 500 });
  },
  maxRequestBodySize: SESSION_LIMITS.maxControlBodyBytes,
  routes: {
    [RUNNER_ROUTES.health]: new Response("ok"),
    [RUNNER_ROUTES.events]: { GET: streamEvents },
    [RUNNER_ROUTES.stop]: { POST: stopRunner },
    [RUNNER_ROUTES.handoffSettings]: {
      GET: () => Response.json(runnerState.handoffSettings),
      POST: async (request: Request) => setHandoffSettings(await readJson(request)),
    },
    [RUNNER_ROUTES.sessions]: {
      GET: () => Response.json(listSessions()),
      POST: async (request: BunRequest) => {
        const { sessionId, name, folderName, path, env: sentEnv, locked: sentLocked } = await readJson(request);
        const env = readSessionEnv(sentEnv);
        const locked = readLockedSession(sentLocked);
        const isRequest = isIdentifierName(sessionId) && isSessionNameText(name) && isIdentifierName(folderName) && typeof path === "string" && env !== null && locked !== null;
        if (!isRequest) return new Response("expected plain sessionId and folderName, a name, a path, env as names to strings, and locked as tools, allowedTools, settings and env", { status: 400 });
        return startSession({ sessionId, name, folderName, path, ...(env && { env }), ...(locked && { locked }) });
      },
    },
    [`${RUNNER_ROUTES.sessions}/:sessionId/send`]: {
      POST: async (request: BunRequest) => {
        const body = await readJson(request);
        const text = typeof body.text === "string" ? body.text : "";
        const images = readSentImages(body.images);
        // Checked as it will go in: control characters are taken out first.
        if (!images || (!removeControlCharacters(text).trim() && images.length === 0)) {
          return new Response("expected text or images", { status: 400 });
        }
        const requestId = typeof body.requestId === "string" && body.requestId.length <= SESSION_LIMITS.maxIdTextLength ? body.requestId : undefined;
        return sendToSession(sessionIdOf(request), text, images, requestId);
      },
    },
    [`${RUNNER_ROUTES.sessions}/:sessionId/rename`]: {
      POST: async (request: BunRequest) => {
        const { name } = await readJson(request);
        if (!isSessionNameText(name)) return new Response("expected a name: text without line breaks or hidden characters", { status: 400 });
        // A session still starting is renamed once it has.
        if (isIdentifierName(sessionIdOf(request))) await waitForStart(sessionIdOf(request));
        const session = heldSessionOf(request);
        if (!session) return noSuchSession(sessionIdOf(request));
        heldSessions.set(session.summary.sessionId, { ...session, summary: { ...session.summary, name } });
        broadcastSessions();
        return new Response(null, { status: 204 });
      },
    },
    [`${RUNNER_ROUTES.sessions}/:sessionId/answer-permission`]: {
      POST: async (request: BunRequest) => {
        const { toolUseId, isAllowed } = await readJson(request);
        return answerPermission(sessionIdOf(request), toolUseId, isAllowed);
      },
    },
    [`${RUNNER_ROUTES.sessions}/:sessionId/answer-questions`]: {
      POST: async (request: BunRequest) => {
        const { toolUseId, answers } = await readJson(request);
        return answerQuestions(sessionIdOf(request), toolUseId, answers);
      },
    },
    [`${RUNNER_ROUTES.sessions}/:sessionId/reply-level`]: {
      POST: async (request: BunRequest) => setReplyLevel(sessionIdOf(request), (await readJson(request)).level),
    },
    [`${RUNNER_ROUTES.sessions}/:sessionId/interrupt`]: {
      POST: (request: BunRequest) => interruptSession(sessionIdOf(request)),
    },
    [`${RUNNER_ROUTES.sessions}/:sessionId/send-now`]: {
      POST: async (request: BunRequest) => sendWaitingNow(sessionIdOf(request), (await readJson(request)).messageId),
    },
    [`${RUNNER_ROUTES.sessions}/:sessionId/hand-off`]: {
      POST: (request: BunRequest) => handOffSession(sessionIdOf(request)),
    },
    [`${RUNNER_ROUTES.sessions}/:sessionId/stop`]: {
      POST: async (request: BunRequest) => {
        // A session still starting is stopped once it has.
        if (isIdentifierName(sessionIdOf(request))) await waitForStart(sessionIdOf(request));
        const session = heldSessionOf(request);
        if (!session) return noSuchSession(sessionIdOf(request));
        // Its turn may end while it stops, which mustn't start a waiting restart.
        updateHeldSession(sessionIdOf(request), session.heldId, { isStopping: true });
        await endSession(session);
        return new Response(null, { status: 204 });
      },
    },
    [`${RUNNER_ROUTES.sessions}/:sessionId/restart`]: {
      POST: async (request: BunRequest) => {
        const env = readSessionEnv((await readJson(request)).env);
        if (!env) return new Response("expected env as names to strings", { status: 400 });
        return restartSession(sessionIdOf(request), env);
      },
    },
    [`${RUNNER_ROUTES.sessions}/:sessionId/ask`]: {
      POST: async (request: BunRequest) => askForOutput(sessionIdOf(request), (await readJson(request)).kind),
    },
    [`${RUNNER_ROUTES.sessions}/:sessionId/answer`]: {
      POST: async (request: BunRequest) => {
        const { outputId, choice } = await readJson(request);
        return answerOutput(sessionIdOf(request), outputId, choice);
      },
    },
  },
  fetch: () => new Response("Not found", { status: 404 }),
});
