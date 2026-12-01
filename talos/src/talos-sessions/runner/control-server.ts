// The control socket: the routes talos uses to start, drive, watch and stop
// sessions. Sessions aren't told it, but run as the same user, so they can
// reach it (see MODULES.md's known limit).
import { rm } from "node:fs/promises";
import type { BunRequest } from "bun";
import { isIdentifierName, readSentImages } from "../shapes";
import { RUNNER_ROUTES, encodeRunnerEvent, sessionNameOf } from "../client/runner-protocol";
import { endSession, startSession, waitForStart } from "./lifecycle";
import { noSuchSession } from "./refuse";
import { handOffSession, setHandoffSettings } from "./handoff";
import { setReplyLevel } from "./reply";
import { log, paths } from "./inputs";
import { sendToSession } from "./messages";
import { answerOutput, answerPermission, answerQuestions, askForOutput, interruptSession, sendWaitingNow } from "./session-state";
import { SESSION_LIMITS } from "../limits";
import { eventListeners, heldSessions, listSessions, runnerState } from "./store";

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
      heldSessions.forEach(({ entries }, sessionName) =>
        controller.enqueue(encodeRunnerEvent({ type: "session-entries", sessionName, entries })),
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
  const sessionName = sessionNameOf(request);
  return isIdentifierName(sessionName) ? heldSessions.get(sessionName) : undefined;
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
        const { sessionName, folderName, path } = await readJson(request);
        const isRequest = isIdentifierName(sessionName) && isIdentifierName(folderName) && typeof path === "string";
        if (!isRequest) return new Response("expected plain sessionName and folderName, and a path", { status: 400 });
        return startSession({ sessionName, folderName, path });
      },
    },
    [`${RUNNER_ROUTES.sessions}/:sessionName/send`]: {
      POST: async (request: BunRequest) => {
        const body = await readJson(request);
        const text = typeof body.text === "string" ? body.text : "";
        const images = readSentImages(body.images);
        if (!images || (!text.trim() && images.length === 0)) {
          return new Response("expected text or images", { status: 400 });
        }
        const requestId = typeof body.requestId === "string" && body.requestId.length <= SESSION_LIMITS.maxIdTextLength ? body.requestId : undefined;
        return sendToSession(sessionNameOf(request), text, images, requestId);
      },
    },
    [`${RUNNER_ROUTES.sessions}/:sessionName/answer-permission`]: {
      POST: async (request: BunRequest) => {
        const { toolUseId, isAllowed } = await readJson(request);
        return answerPermission(sessionNameOf(request), toolUseId, isAllowed);
      },
    },
    [`${RUNNER_ROUTES.sessions}/:sessionName/answer-questions`]: {
      POST: async (request: BunRequest) => {
        const { toolUseId, answers } = await readJson(request);
        return answerQuestions(sessionNameOf(request), toolUseId, answers);
      },
    },
    [`${RUNNER_ROUTES.sessions}/:sessionName/reply-level`]: {
      POST: async (request: BunRequest) => setReplyLevel(sessionNameOf(request), (await readJson(request)).level),
    },
    [`${RUNNER_ROUTES.sessions}/:sessionName/interrupt`]: {
      POST: (request: BunRequest) => interruptSession(sessionNameOf(request)),
    },
    [`${RUNNER_ROUTES.sessions}/:sessionName/send-now`]: {
      POST: async (request: BunRequest) => sendWaitingNow(sessionNameOf(request), (await readJson(request)).messageId),
    },
    [`${RUNNER_ROUTES.sessions}/:sessionName/hand-off`]: {
      POST: (request: BunRequest) => handOffSession(sessionNameOf(request)),
    },
    [`${RUNNER_ROUTES.sessions}/:sessionName/stop`]: {
      POST: async (request: BunRequest) => {
        // A session still starting is stopped once it has.
        if (isIdentifierName(sessionNameOf(request))) await waitForStart(sessionNameOf(request));
        const session = heldSessionOf(request);
        if (!session) return noSuchSession(sessionNameOf(request));
        await endSession(session);
        return new Response(null, { status: 204 });
      },
    },
    [`${RUNNER_ROUTES.sessions}/:sessionName/ask`]: {
      POST: async (request: BunRequest) => askForOutput(sessionNameOf(request), (await readJson(request)).kind),
    },
    [`${RUNNER_ROUTES.sessions}/:sessionName/answer`]: {
      POST: async (request: BunRequest) => {
        const { outputId, choice } = await readJson(request);
        return answerOutput(sessionNameOf(request), outputId, choice);
      },
    },
  },
  fetch: () => new Response("Not found", { status: 404 }),
});
