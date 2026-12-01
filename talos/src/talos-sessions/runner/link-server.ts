// The link socket: where each session's mod checks in, gets talos's tools, and
// asks about each tool call and Stop. The summary says whether the link is up.
import { steadyNow } from "../constants";
import {
  LINK_ROUTES,
  readCheckIn,
  readToolCallAsk,
  readToolCheckAsk,
  type CheckInAnswer,
  type OfferedTool,
  type StopAnswer,
  type ToolCallAnswer,
  type ToolCheckAnswer,
  readStopReply,
  type PromptAnswer,
} from "../link/link-protocol";
import { parseJsonOrNull } from "../json";
import { SESSION_LIMITS } from "../limits";
import type { LinkState } from "../shapes";
import { catalog, linkSilenceMs, log } from "./inputs";
import { checkReply, replyInstructions } from "./reply";
import { applyLaneEvent } from "./session-state";
import { findKindByTool } from "../kinds";
import { onlyToolOf, stepLane, type LaneEvent } from "../lanes/lane";
import { broadcastSessions, heldSessions, runnerState, updateHeldSession, type HeldSession, type SessionLink } from "./store";

const FORBIDDEN = () => new Response(null, { status: 403 });
const BAD_REQUEST = () => new Response(null, { status: 400 });

const findSession = (isIt: (link: SessionLink) => boolean): HeldSession | undefined => [...heldSessions.values()].find((session) => isIt(session.link));

const changeLink = (session: HeldSession, change: Partial<SessionLink>, linkState?: LinkState): void => {
  const { sessionName } = session.summary;
  const current = heldSessions.get(sessionName);
  if (current?.heldId !== session.heldId) return;
  const summary = linkState ? { ...current.summary, link: linkState } : current.summary;
  updateHeldSession(sessionName, session.heldId, { link: { ...current.link, ...change }, summary });
  if (linkState) broadcastSessions();
};

// The session keeps running and takes messages, but talos's tools and asks
// need the mod, so asks are refused.
const loseLink = (session: HeldSession, why: string): void => {
  if (heldSessions.get(session.summary.sessionName)?.summary.link === "lost") return;
  log.warn(`runner: lost the link to ${session.summary.sessionName}: ${why}`);
  changeLink(session, { secret: null }, "lost");
};

const bearerSecret = (request: Request): string | null => /^Bearer (.+)$/.exec(request.headers.get("authorization") ?? "")?.[1] ?? null;

const readBody = async (request: Request): Promise<unknown> => {
  const text = await request.text();
  return text.length > SESSION_LIMITS.maxLinkBodyBytes ? null : parseJsonOrNull(text);
};

// A second check-in with a spent token comes from a mod that started over (a
// reload) and lost its secret: the link it had is gone.
const answerCheckIn = async (request: Request): Promise<Response> => {
  const checkIn = readCheckIn(await readBody(request));
  if (!checkIn) return BAD_REQUEST();
  const session = findSession((link) => link.token === checkIn.token);
  if (!session) return FORBIDDEN();
  if (session.link.isCheckedIn) {
    loseLink(session, "its mod checked in again");
    return FORBIDDEN();
  }
  // Claude Code leaves the mod off outside its engines range, so this holds
  // unless something swapped the binary under the runner.
  const { expectedClaudeVersion } = runnerState;
  if (expectedClaudeVersion && checkIn.version !== expectedClaudeVersion) {
    loseLink(session, `it runs Claude Code ${checkIn.version}, not ${expectedClaudeVersion}`);
    return FORBIDDEN();
  }
  const secret = crypto.randomUUID();
  changeLink(session, { isCheckedIn: true, secret, lastHeardAtMs: steadyNow() }, "linked");
  log.event(`runner: ${session.summary.sessionName} checked in (Claude Code ${checkIn.version}, mod ${checkIn.snapshot})`);
  return Response.json({ secret, tools: offeredTools() } satisfies CheckInAnswer);
};

// The kinds live only here, so the tools offered and the tools checked can't drift.
const offeredTools = (): OfferedTool[] => catalog().kinds.map(({ toolName, description, inputSchema }) => ({ name: toolName, description, inputSchema }));

// Nothing is saved for a call the lane would turn down. Gives why it couldn't be saved.
const saveFirst = async ({ summary: { sessionName }, lane }: HeldSession, call: Extract<LaneEvent, { type: "tool-call" }>): Promise<string | null> => {
  const save = findKindByTool(catalog(), call.toolName)?.save;
  const sent = save && stepLane(lane, call, steadyNow(), catalog()).sent;
  if (!save || !sent) return null;
  const saving = save(sent.fields, { sessionName, outputId: call.outputId }).catch((error: unknown) => {
    log.warn(`runner: couldn't save ${sessionName}'s ${sent.kind}: ${error}`);
    return "That couldn't be saved.";
  });
  return Promise.race([saving, Bun.sleep(SESSION_LIMITS.saveWaitMs).then(() => "That took too long to save.")]);
};

// The session's tool call waits on this answer, and the mod gives up after 2 s,
// so nothing here waits on anything but a kind's save, which has its own limit.
const answerToolCall = async (session: HeldSession, request: Request): Promise<Response> => {
  const ask = readToolCallAsk(await readBody(request));
  if (!ask) return BAD_REQUEST();
  const { tool: toolName, input: toolInput, isSubagent, toolUseId } = ask;
  const { sessionName } = session.summary;
  const call = { type: "tool-call" as const, toolName, toolInput, isSubagent, toolUseId, outputId: crypto.randomUUID() };
  const problem = await saveFirst(heldSessions.get(sessionName) ?? session, call);
  if (problem !== null) return Response.json({ deny: problem } satisfies ToolCallAnswer);
  // It may have ended while that was saved, and a new one taken its name.
  if (heldSessions.get(sessionName)?.heldId !== session.heldId) return FORBIDDEN();
  const reply = applyLaneEvent(sessionName, call);
  // A tool call always gets a result or a denial; the fallback is for the types.
  const answer: ToolCallAnswer = reply && ("result" in reply || "deny" in reply) ? reply : { deny: "talos has no answer for this call." };
  return Response.json(answer);
};

// The lane changes before a message goes in, so this answer is always the
// rule for the turn the call belongs to.
const answerToolCheck = async (session: HeldSession, request: Request): Promise<Response> => {
  const ask = readToolCheckAsk(await readBody(request));
  if (!ask) return BAD_REQUEST();
  const current = heldSessions.get(session.summary.sessionName);
  const onlyTool = current ? onlyToolOf(current.lane, catalog()) : null;
  const isDenied = onlyTool !== null && !ask.isSubagent && ask.tool !== onlyTool;
  return Response.json((isDenied ? { deny: `Only ${onlyTool} is allowed this turn.` } : {}) satisfies ToolCheckAnswer);
};

const answerStop = async (session: HeldSession, request: Request): Promise<Response> => {
  const text = readStopReply(await readBody(request));
  const { sessionName } = session.summary;
  const reply = applyLaneEvent(sessionName, { type: "stop" });
  const block = reply && "block" in reply ? reply.block : checkReply(sessionName, text);
  return Response.json((block === null ? {} : { block }) satisfies StopAnswer);
};

const answerPrompt = (session: HeldSession): Response => {
  const context = replyInstructions(session.summary.sessionName);
  return Response.json((context === null ? {} : { context }) satisfies PromptAnswer);
};

const answerLinkRequest = async (request: Request): Promise<Response> => {
  const { pathname } = new URL(request.url);
  if (request.method === "POST" && pathname === LINK_ROUTES.checkIn) return answerCheckIn(request);
  const secret = bearerSecret(request);
  const session = secret ? findSession((link) => link.secret === secret) : undefined;
  if (!session) return FORBIDDEN();
  // Any request from the mod counts as word from it; a heartbeat says nothing else.
  changeLink(session, { lastHeardAtMs: steadyNow() });
  if (request.method === "POST" && pathname === LINK_ROUTES.heartbeat) return new Response(null, { status: 204 });
  if (request.method === "POST" && pathname === LINK_ROUTES.toolCall) return answerToolCall(session, request);
  if (request.method === "POST" && pathname === LINK_ROUTES.toolCheck) return answerToolCheck(session, request);
  if (request.method === "POST" && pathname === LINK_ROUTES.stop) return answerStop(session, request);
  if (request.method === "POST" && pathname === LINK_ROUTES.prompt) return answerPrompt(session);
  return new Response(null, { status: 404 });
};

export const linkServeOptions = (linkSocket: string) => ({
  unix: linkSocket,
  maxRequestBodySize: SESSION_LIMITS.maxLinkBodyBytes,
  fetch: answerLinkRequest,
});

// A mod gone quiet is gone: a hook stuck in a loop leaves it dead while the
// session runs on.
export const checkLinkSilence = (): void =>
  [...heldSessions.values()].forEach((session) => {
    const { secret, lastHeardAtMs } = session.link;
    if (secret !== null && steadyNow() - lastHeardAtMs > linkSilenceMs()) loseLink(session, "its mod went quiet");
  });
