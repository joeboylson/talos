// What talos passes in to runSessionRunner. Every runner file reads them from
// here, so none makes its own logger or folder check when it loads.
import { CLAUDE_COMMAND, homePaths, type HomePaths } from "../constants";
import type { FolderRefusalCode } from "../client/runner-protocol";
import type { Catalog, OutputKind, TurnShape } from "../kinds";
import { SESSION_LIMITS } from "../limits";
import type { ReplyLengthInput } from "../reply-length";

export type SessionsLogger = {
  event: (message: string) => void;
  detail: (message: string) => void;
  warn: (message: string) => void;
};
// Whether a session may start in this folder, and if not, why (the reason is
// shown to the person). Asked on every start request. It must also make sure
// the path is a folder that's there: the runner doesn't look, since a bad disk
// would stop every session while it waited. It should answer within a time
// limit of its own: a name stays taken until it does.
export type FolderCheckResult = { isAllowed: true } | { isAllowed: false; code: FolderRefusalCode; reason: string };
export type FolderCheck = (folderName: string, path: string) => Promise<FolderCheckResult>;

// kind: the asked-for kind whose fields hold the note. noteOf: the note to
// save. resumeText: the message that has the cleared session pick up, given
// where the note is, and whether messages from the person come next. It's sent
// as the person's own, so it mustn't hold anything from the note.
export type HandoffInput = {
  kind: string;
  noteOf: (fields: Record<string, unknown>) => string;
  resumeText: (fields: Record<string, unknown>, notePath: string, hasMessagesWaiting: boolean) => string;
};

export type RunnerInputs = {
  // The folder the module keeps its own files in.
  home: string;
  log: SessionsLogger;
  checkFolder: FolderCheck;
  // The kinds of structured output talos defines, and what a normal turn may send.
  kinds: readonly OutputKind[];
  proseTurn: TurnShape;
  // How sessions hand off; without it they don't, and Claude Code compacts a
  // full conversation as usual.
  handoff?: HandoffInput;
  // How long sessions' replies may be; without it they can be any length.
  replyLength?: ReplyLengthInput;
  // A session ended, so what its kinds saved can go. Its name may be used again
  // once this returns.
  onSessionEnd?: (sessionName: string) => void;
  // The command that runs Claude Code. Tests pass a stand-in.
  claudeCommand?: readonly string[];
  // How long a session may take to report its start (SESSION_LIMITS.startLongestWaitMs),
  // and how long its mod may go quiet (SESSION_LIMITS.linkSilenceMs).
  startLongestWaitMs?: number;
  linkSilenceMs?: number;
};

const given: RunnerInputs = {
  home: "",
  log: { event: console.log, detail: () => {}, warn: console.warn },
  checkFolder: async () => ({ isAllowed: false, code: "folder-not-allowed", reason: "no folders are allowed" }),
  kinds: [],
  proseTurn: { output: "prose", optional: [] },
};

export const useRunnerInputs = (inputs: RunnerInputs): void => {
  Object.assign(given, inputs);
};

export const log: SessionsLogger = {
  event: (message) => given.log.event(message),
  detail: (message) => given.log.detail(message),
  warn: (message) => given.log.warn(message),
};

export const checkFolder: FolderCheck = (folderName, path) => given.checkFolder(folderName, path);

export const paths = (): HomePaths => homePaths(given.home);


export const claudeCommand = (): readonly string[] => given.claudeCommand ?? [CLAUDE_COMMAND];

export const startLongestWaitMs = (): number => given.startLongestWaitMs ?? SESSION_LIMITS.startLongestWaitMs;
export const linkSilenceMs = (): number => given.linkSilenceMs ?? SESSION_LIMITS.linkSilenceMs;

export const handoffInput = (): HandoffInput | undefined => given.handoff;

export const replyLengthInput = (): ReplyLengthInput | undefined => given.replyLength;

export const onSessionEnd = (sessionName: string): void => given.onSessionEnd?.(sessionName);

export const catalog = (): Catalog => ({ kinds: given.kinds, proseTurn: given.proseTurn });
