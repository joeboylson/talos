import { GROUP_OF_STATE, SESSION_STATE_GROUPS, openDecisionOf, progressOf, statusOf, textAsSaved, type ContextUse, type HandoffSettings, type HandoffStage, type LinkState, type LoopShown, type PermissionAsk, type SentImage, type MachineSummary, type SessionDecision, type SessionEntry, type SessionProgress, type SessionState, type SessionStatus, type WaitingMessageShown } from "talos-shared";

import type { FolderAddress } from "@/folder-lists";
import { addressOfPath } from "@/folder-rows";

export type SessionRow = {
  machineId: string;
  machineName: string;
  sessionId: string;
  name: string;
  // The folder it started in, and where that is among its machine's folders
  // (null: none holds it any more).
  path: string;
  folderAddress: FolderAddress | null;
  state: SessionState;
  // False while its machine is offline: the row shows what it last reported.
  isMachineConnected: boolean;
  status?: SessionStatus;
  decision?: SessionDecision;
  // It needs the person mid-turn: a permission question, or (with none
  // listed) a start that never finished.
  isPromptShowing: boolean;
  link?: LinkState;
  isSelfStarted?: true;
  // Messages waiting for the turn to be over, sent from any page.
  waitingMessages?: WaitingMessageShown[];
  // How full its conversation is, and how and when it hands off.
  context?: ContextUse;
  handoff?: HandoffStage;
  handoffSettings?: HandoffSettings;
  loop?: LoopShown;
  progress?: SessionProgress;
  replyLevel?: number;
  // Permission questions waiting, answered here.
  permissionAsks?: PermissionAsk[];
  account?: string;
  manager?: string;
};

export const sessionKey = (machineId: string, sessionId: string): string => `${machineId}:${sessionId}`;

// Every session on the person's machines, by machine then session. An offline
// machine's are the ones it last reported.
export const buildSessionRows = (machines: MachineSummary[]): SessionRow[] =>
  machines
    .flatMap((machine) =>
      (machine.sessions ?? []).map((session) => {
        const { machineId, machineName, isConnected: isMachineConnected } = machine;
        const status = statusOf(session);
        const decision = openDecisionOf(session);
        const progress = progressOf(session);
        const { sessionId, name, path, state, link, isSelfStarted, waitingMessages, permissionAsks, context, handoff, handoffSettings, loop, replyLevel, account, manager } = session;
        const isPromptShowing = state === "needs-you" && session.isTurnOver === false;
        return {
          machineId,
          machineName,
          sessionId,
          name,
          path,
          folderAddress: addressOfPath(machine, path),
          state,
          isMachineConnected,
          isPromptShowing,
          ...(status && { status }),
          ...(decision && { decision }),
          ...(link && { link }),
          ...(isSelfStarted && { isSelfStarted }),
          ...(waitingMessages && { waitingMessages }),
          ...(permissionAsks && { permissionAsks }),
          ...(context && { context }),
          ...(handoff && { handoff }),
          ...(handoffSettings && { handoffSettings }),
          ...(loop && { loop }),
          ...(progress && { progress }),
          ...(replyLevel && { replyLevel }),
          ...(account && { account }),
          ...(manager && { manager }),
        };
      }),
    )
    .sort(
      (first, second) =>
        first.machineName.localeCompare(second.machineName) || first.name.localeCompare(second.name) || first.sessionId.localeCompare(second.sessionId),
    );

export const findSessionRow = (machines: MachineSummary[], machineName: string, sessionId: string): SessionRow | null =>
  buildSessionRows(machines).find((row) => row.machineName === machineName && row.sessionId === sessionId) ?? null;

// A message sent from the page, with previews of its images, shown as
// waiting until Claude Code saves it.
// requestId: the send's own id, so a refusal of it takes its bubble away.
// sentImages: what was sent, to give back with the text if it's returned.
// isUnconfirmed: sent just before the connection dropped, so maybe never received.
export type WaitingPrompt = { text: string; imagePreviewUrls: string[]; requestId?: string; sentImages?: SentImage[]; isUnconfirmed?: true };

// The first waiting message with the same text and number of images is the
// one Claude Code just saved. Both sides are trimmed, since a long message's
// saved copy is trimmed again after its cut.
export const removeAnsweredPrompt = (
  waitingPrompts: WaitingPrompt[],
  answeredPrompt: Extract<SessionEntry, { kind: "prompt" }>,
): WaitingPrompt[] => {
  const answeredIndex = waitingPrompts.findIndex(
    ({ text, imagePreviewUrls }) => textAsSaved(text).trim() === answeredPrompt.text.trim() && imagePreviewUrls.length === answeredPrompt.imageCount,
  );
  return answeredIndex === -1 ? waitingPrompts : waitingPrompts.filter((_, index) => index !== answeredIndex);
};

// An offline machine's sessions are offline, whatever they were doing.
export const SESSION_GROUPS = [...SESSION_STATE_GROUPS, "Offline"] as const;
export type SessionGroup = (typeof SESSION_GROUPS)[number];

const groupOf = ({ isMachineConnected, state }: SessionRow): SessionGroup => (isMachineConnected ? GROUP_OF_STATE[state] : "Offline");

// Each group with any sessions, which keep the order they came in.
export const groupSessionRows = (rows: readonly SessionRow[]): { group: SessionGroup; rows: SessionRow[] }[] =>
  SESSION_GROUPS.map((group) => ({ group, rows: rows.filter((row) => groupOf(row) === group) })).filter((found) => found.rows.length > 0);
