import { readAskedQuestions, type AskedQuestion } from "./questions";
import { readHandoffSettings, type ContextUse, type HandoffSettings } from "./handoff-settings";
import { COPIED_LIMITS as LIMITS } from "./limits";

// A session's state, as its stream says.
// starting: Claude Code is loading. idle: waiting for a message.
// working: answering. needs-you: waiting on the person: a question of its own
// open, or a permission question to answer from the page.
export const SESSION_STATES = ["starting", "idle", "working", "needs-you"] as const;
export type SessionState = (typeof SESSION_STATES)[number];
// Where a session's mod stands: checked in, or gone since. Missing means it
// hasn't checked in (or the sender is older).
export const LINK_STATES = ["linked", "lost"] as const;
export type LinkState = (typeof LINK_STATES)[number];

// For each kind asked for: where the latest ask stands, and its latest answer.
export const ASK_STATES = ["asking", "answered", "no-response"] as const;
export type AskState = (typeof ASK_STATES)[number];
export type Ask = { state: AskState; atMs: number; latest?: Record<string, unknown> };
// An output the session sent that waits for the person's answer.
export type OpenOutput = { id: string; kind: string; fields: Record<string, unknown>; atMs: number };
// The newest output of a kind that keeps it. atMs is on the wall clock, unlike
// the others' times, so it can be shown and compared with other events.
export type LatestOutput = { id: string; fields: Record<string, unknown>; atMs: number };

// The fields are talos's kinds' own; talos's session-bridge.ts checks them.
export type SessionSummary = {
  // The caller's key for it, which never changes; name is what's shown.
  sessionId: string;
  name: string;
  folderName: string;
  // The folder it started in: the named folder, or one inside it.
  path: string;
  state: SessionState;
  asks: Record<string, Ask>;
  openOutputs: OpenOutput[];
  // How long its replies may be, if that's limited (see reply-length.ts).
  replyLevel?: number;
  // By kind, for the kinds that keep their newest.
  latestOutputs?: Record<string, LatestOutput>;
  // Whether the turn is over: "needs-you" with it over is a question waiting
  // for its answer; with it running, a permission question.
  // Missing (an older sender) counts as over.
  isTurnOver?: boolean;
  link?: LinkState;
  // The turn running now was started by Claude Code on its own, not a message.
  isSelfStarted?: true;
  // Messages from the page waiting for the turn to be over, oldest first.
  waitingMessages?: WaitingMessageShown[];
  // How full its conversation is, once Claude Code has said.
  context?: ContextUse;
  // How far its handoff has got, while it's handing off, and when sessions do.
  handoff?: HandoffStage;
  handoffSettings?: HandoffSettings;
  // Permission questions waiting, oldest first, each answered from the page by
  // its id.
  permissionAsks?: PermissionAskShown[];
};
export const HANDOFF_STAGES = ["wanted", "writing", "clearing"] as const;
export type HandoffStage = (typeof HANDOFF_STAGES)[number];

// A message waiting for the turn to be over, and the id to send it now by.
export type WaitingMessageShown = { id: string; text: string };
// details: everything the call would do, or null if it can't all be shown, and
// then it can't be allowed. questions: Claude asks the person these, rather
// than whether a tool may run.
export type CallDetail = { name: string; text: string };
export type PermissionAskShown = { id: string; tool: string; details: CallDetail[] | null; questions?: AskedQuestion[] };

// One thing in a session's conversation, read from Claude Code's saved
// conversation as it grows: a message someone sent, text Claude wrote, or a
// tool Claude ran. A tool is sent again, with the same entryId, when it ends.
export const TOOL_OUTCOMES = ["running", "done", "failed"] as const;
export type ToolOutcome = (typeof TOOL_OUTCOMES)[number];

export type UnnumberedEntry =
  | { kind: "prompt"; entryId: string; text: string; imageCount: number }
  // isReplaced: too long, so a shorter reply is taking its place. Not shown.
  | { kind: "text"; entryId: string; text: string; isReplaced?: true }
  | { kind: "tool"; entryId: string; toolName: string; summary: string; outcome: ToolOutcome }
  // A structured output the session sent in a normal turn, like a decision.
  | { kind: "output"; entryId: string; outputKind: string; fields: Record<string, unknown> }
  // Stands in for an item that failed its check, so the other end sees something
  // was there. The bad data itself never travels.
  | { kind: "dropped"; entryId: string; droppedKind: string; reason: string };

// position is the item's place in its session's conversation, counted by the
// session runner as it reads it. Every side keeps entries in that order and
// trims the lowest first, so an old entry that arrives again can't come back
// as the newest.
export type SessionEntry = UnnumberedEntry & { position: number };

// An image sent with a message, as base64.
export const IMAGE_MEDIA_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"] as const;
export type ImageMediaType = (typeof IMAGE_MEDIA_TYPES)[number];
export type SentImage = { mediaType: ImageMediaType; dataBase64: string };

const isTextUpTo = (value: unknown, maxLength: number): value is string =>
  typeof value === "string" && value.length <= maxLength;

const isOneOf = <T extends string>(choices: readonly T[], value: unknown): value is T =>
  choices.some((choice) => choice === value);

const fieldOf = (item: object, field: string): unknown => Reflect.get(item, field);

const textEncoder = new TextEncoder();
export const jsonByteLength = (value: unknown): number => textEncoder.encode(JSON.stringify(value)).length;

const isFields = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value) && jsonByteLength(value) <= LIMITS.maxOutputFieldsBytes;

const IDENTIFIER_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;

// A name in identifier form ("fix-login"), so it can't carry path pieces like
// "../.." into a command or a path.
export const isIdentifierName = (value: unknown): value is string =>
  typeof value === "string" && value.length <= LIMITS.maxIdentifierLength && IDENTIFIER_NAME.test(value);

// A session's name, only ever shown: any text but line breaks, other control
// characters and ones that hide or reorder text (zero-width, bidi, line and
// paragraph separators), with no spaces at either end.
export const isSessionNameText = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= LIMITS.maxNameTextLength && value.trim() === value && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value);


export const isPlainObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

// A bad ask or open output is left out rather than turning down the whole list.
// The size cap is on its fields, as the lane checks them, never its wrapper.
const readAsks = (value: unknown): Record<string, Ask> => {
  if (!isPlainObject(value)) return {};
  const readAsk = (ask: unknown): Ask | null => {
    if (!isPlainObject(ask)) return null;
    const { state, atMs, latest } = ask;
    if (!isOneOf(ASK_STATES, state) || typeof atMs !== "number") return null;
    return isFields(latest) ? { state, atMs, latest } : { state, atMs };
  };
  return Object.fromEntries(
    Object.entries(value).flatMap(([kind, ask]) => {
      const read = readAsk(ask);
      return read && isTextUpTo(kind, LIMITS.maxNameTextLength) ? [[kind, read]] : [];
    }),
  );
};

const readOpenOutputs = (value: unknown): OpenOutput[] =>
  (Array.isArray(value) ? value.slice(0, LIMITS.maxOpenOutputs) : []).flatMap((output: unknown) => {
    if (!isPlainObject(output)) return [];
    const { id, kind, fields, atMs } = output;
    const isOutput = isTextUpTo(id, LIMITS.maxIdTextLength) && isTextUpTo(kind, LIMITS.maxNameTextLength) && isFields(fields) && typeof atMs === "number";
    return isOutput ? [{ id, kind, fields, atMs }] : [];
  });

const readLatestOutputs = (value: unknown): Record<string, LatestOutput> =>
  Object.fromEntries(
    Object.entries(isPlainObject(value) ? value : {}).flatMap(([kind, output]) => {
      if (!isPlainObject(output) || !isTextUpTo(kind, LIMITS.maxNameTextLength)) return [];
      const { id, fields, atMs } = output;
      return isTextUpTo(id, LIMITS.maxIdTextLength) && isFields(fields) && typeof atMs === "number" ? [[kind, { id, fields, atMs }]] : [];
    }),
  );

const readCallDetails = (value: unknown): CallDetail[] | null => {
  if (!Array.isArray(value) || !value.every((detail) => isPlainObject(detail) && typeof detail.name === "string" && typeof detail.text === "string")) return null;
  const details = value.map(({ name, text }: CallDetail) => ({ name, text }));
  return jsonByteLength(details) <= LIMITS.maxCallDetailsBytes ? details : null;
};

const readPermissionAsks = (value: unknown): PermissionAskShown[] =>
  (Array.isArray(value) ? value.slice(0, LIMITS.maxOpenOutputs) : []).flatMap((ask: unknown) => {
    if (!isPlainObject(ask)) return [];
    const { id, tool } = ask;
    const isAsk = isTextUpTo(id, LIMITS.maxIdTextLength) && isTextUpTo(tool, LIMITS.maxNameTextLength);
    const questions = readAskedQuestions(ask.questions);
    return isAsk ? [{ id, tool, details: readCallDetails(ask.details), ...(questions && { questions }) }] : [];
  });

const isWaitingMessage = (value: unknown): value is WaitingMessageShown =>
  typeof value === "object" &&
  value !== null &&
  isTextUpTo(fieldOf(value, "id"), LIMITS.maxIdTextLength) &&
  isTextUpTo(fieldOf(value, "text"), LIMITS.maxEntryTextLength);

const readContextUse = (value: unknown): ContextUse | null => {
  const [usedTokens, maxTokens] = ["usedTokens", "maxTokens"].map((field) => (typeof value === "object" && value !== null ? Reflect.get(value, field) : null));
  const isUse = Number.isSafeInteger(usedTokens) && Number.isSafeInteger(maxTokens) && usedTokens >= 0 && maxTokens > 0;
  return isUse ? { usedTokens, maxTokens } : null;
};

const isPathText = (value: unknown): value is string => isTextUpTo(value, LIMITS.maxPathLength) && value.length > 0;

export const readSessionList = (value: unknown): SessionSummary[] | null => {
  if (!Array.isArray(value) || value.length > LIMITS.maxSessions) return null;
  const isSession = (item: unknown): boolean =>
    typeof item === "object" &&
    item !== null &&
    isIdentifierName(fieldOf(item, "sessionId")) &&
    isSessionNameText(fieldOf(item, "name")) &&
    isIdentifierName(fieldOf(item, "folderName")) &&
    isPathText(fieldOf(item, "path")) &&
    isOneOf(SESSION_STATES, fieldOf(item, "state"));
  // Each session is checked on its own: a bad one is left out, not the whole list.
  return value.filter(isSession).map((item) => {
    const { sessionId, name, folderName, path, state } = item as SessionSummary;
    const isTurnOver = fieldOf(item as object, "isTurnOver");
    const link = fieldOf(item as object, "link");
    const isSelfStarted = fieldOf(item as object, "isSelfStarted");
    const waitingMessages = fieldOf(item as object, "waitingMessages");
    const permissionAsks = readPermissionAsks(fieldOf(item as object, "permissionAsks"));
    const replyLevel = fieldOf(item as object, "replyLevel");
    const latestOutputs = readLatestOutputs(fieldOf(item as object, "latestOutputs"));
    const context = readContextUse(fieldOf(item as object, "context"));
    const handoff = fieldOf(item as object, "handoff");
    const handoffSettings = readHandoffSettings(fieldOf(item as object, "handoffSettings"));
    const isWaitingList =
      Array.isArray(waitingMessages) &&
      waitingMessages.length <= LIMITS.maxQueuedMessages &&
      waitingMessages.every(isWaitingMessage);
    return {
      sessionId,
      name,
      folderName,
      path,
      state,
      asks: readAsks(fieldOf(item as object, "asks")),
      openOutputs: readOpenOutputs(fieldOf(item as object, "openOutputs")),
      ...(typeof isTurnOver === "boolean" && { isTurnOver }),
      ...(isOneOf(LINK_STATES, link) && { link }),
      ...(isSelfStarted === true && { isSelfStarted }),
      ...(isWaitingList && waitingMessages.length > 0 && { waitingMessages: waitingMessages.map(({ id, text }: WaitingMessageShown) => ({ id, text })) }),
      ...(permissionAsks.length > 0 && { permissionAsks }),
      ...(Number.isSafeInteger(replyLevel) && Number(replyLevel) >= 1 && { replyLevel: Number(replyLevel) }),
      ...(Object.keys(latestOutputs).length > 0 && { latestOutputs }),
      ...(context && { context }),
      ...(isOneOf(HANDOFF_STAGES, handoff) && { handoff }),
      ...(handoffSettings && { handoffSettings }),
    };
  });
};

// One entry, or null if it isn't a valid one. Whoever makes entries checks each
// with this, since readSessionEntries turns down a whole list for one bad entry.
const isPosition = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;

export const readSessionEntry = (item: unknown): SessionEntry | null => {
  if (typeof item !== "object" || item === null) return null;
  const position = fieldOf(item, "position");
  if (!isPosition(position)) return null;
  const entry = readUnnumberedEntry(item);
  return entry && { ...entry, position };
};

const readUnnumberedEntry = (item: object): UnnumberedEntry | null => {
  const entryId = fieldOf(item, "entryId");
  const kind = fieldOf(item, "kind");
  if (!isTextUpTo(entryId, LIMITS.maxIdTextLength)) return null;

  if (kind === "prompt") {
    const text = fieldOf(item, "text");
    const imageCount = fieldOf(item, "imageCount");
    const hasImageCount = Number.isInteger(imageCount) && Number(imageCount) >= 0;
    return isTextUpTo(text, LIMITS.maxEntryTextLength) && hasImageCount
      ? { kind, entryId, text, imageCount: Math.min(Number(imageCount), LIMITS.maxImagesPerMessage) }
      : null;
  }
  if (kind === "text") {
    const text = fieldOf(item, "text");
    return isTextUpTo(text, LIMITS.maxEntryTextLength) ? { kind, entryId, text, ...(fieldOf(item, "isReplaced") === true && { isReplaced: true as const }) } : null;
  }
  if (kind === "tool") {
    const toolName = fieldOf(item, "toolName");
    const summary = fieldOf(item, "summary");
    const outcome = fieldOf(item, "outcome");
    const isTool =
      isTextUpTo(toolName, LIMITS.maxNameTextLength) &&
      isTextUpTo(summary, LIMITS.maxToolSummaryLength) &&
      isOneOf(TOOL_OUTCOMES, outcome);
    return isTool ? { kind, entryId, toolName, summary, outcome } : null;
  }
  if (kind === "output") {
    const outputKind = fieldOf(item, "outputKind");
    const fields = fieldOf(item, "fields");
    return isTextUpTo(outputKind, LIMITS.maxNameTextLength) && isFields(fields) ? { kind, entryId, outputKind, fields } : null;
  }
  if (kind === "dropped") {
    const droppedKind = fieldOf(item, "droppedKind");
    const reason = fieldOf(item, "reason");
    const isMarker = isTextUpTo(droppedKind, LIMITS.maxNameTextLength) && isTextUpTo(reason, LIMITS.maxNameTextLength);
    return isMarker ? { kind, entryId, droppedKind, reason } : null;
  }
  return null;
};

// A short, stable hash (FNV-1a), so the same bad item gets the same marker id
// each time it's sent and resends don't pile up markers.
const hashOf = (text: string): string => {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193);
  return (hash >>> 0).toString(16);
};
const MAX_HASHED_LENGTH = 10_000;

// The marker for a bad item: its own id if it has a readable one, so a good
// copy sent later replaces it.
export const toDroppedMarker = (item: unknown, reason: string): SessionEntry => {
  const entryId = typeof item === "object" && item !== null ? fieldOf(item, "entryId") : undefined;
  const kind = typeof item === "object" && item !== null ? fieldOf(item, "kind") : undefined;
  const position = typeof item === "object" && item !== null ? fieldOf(item, "position") : undefined;
  const hasReadableId = typeof entryId === "string" && entryId.length > 0 && entryId.length <= LIMITS.maxIdTextLength;
  return {
    kind: "dropped",
    entryId: hasReadableId ? entryId : `dropped:${hashOf(String(JSON.stringify(item) ?? "").slice(0, MAX_HASHED_LENGTH))}`,
    droppedKind: isTextUpTo(kind, LIMITS.maxNameTextLength) ? kind : "unknown",
    reason: reason.slice(0, LIMITS.maxNameTextLength),
    position: isPosition(position) ? position : 0,
  };
};

// Markers past the cap are left out, so a flood of bad items can't push out real ones.
// Counted by position, not id: bad items with no readable id share one.
export const capDroppedMarkers = (entries: SessionEntry[], maxMarkers: number): SessionEntry[] => {
  const markerPositions = entries.flatMap((entry, position) => (entry.kind === "dropped" ? [position] : []));
  const leftOutCount = Math.max(markerPositions.length - Math.max(maxMarkers, 0), 0);
  if (leftOutCount === 0) return entries;
  const leftOutPositions = new Set(markerPositions.slice(0, leftOutCount));
  return entries.filter((_entry, position) => !leftOutPositions.has(position));
};

// Each entry is checked on its own: a bad one becomes a dropped marker in its place.
export const readSessionEntries = (value: unknown): SessionEntry[] | null => {
  if (!Array.isArray(value) || value.length > LIMITS.maxEntriesKept) return null;
  const entries = value.map((item: unknown) => readSessionEntry(item) ?? toDroppedMarker(item, "failed its check"));
  return capDroppedMarkers(entries, LIMITS.maxDroppedPerBatch);
};

// Real base64 only, so junk can't be saved and pasted as an image.
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const isBase64Data = (value: unknown): boolean => typeof value === "string" && value.length > 0 && BASE64.test(value);
export const readSentImages = (value: unknown): SentImage[] | null => {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > LIMITS.maxImagesPerMessage) return null;
  const isImage = (item: unknown): item is SentImage =>
    typeof item === "object" &&
    item !== null &&
    isOneOf(IMAGE_MEDIA_TYPES, fieldOf(item, "mediaType")) &&
    isTextUpTo(fieldOf(item, "dataBase64"), LIMITS.maxImageBase64Length) &&
    isBase64Data(fieldOf(item, "dataBase64"));
  if (!value.every(isImage)) return null;
  return value.map(({ mediaType, dataBase64 }) => ({ mediaType, dataBase64 }));
};

const hasEntryId = (entry: SessionEntry): boolean => typeof entry?.entryId === "string";

const entryTextLength = (entry: SessionEntry): number => {
  if (entry.kind === "tool") return entry.toolName.length + entry.summary.length;
  if (entry.kind === "dropped") return entry.reason.length;
  if (entry.kind === "output") return JSON.stringify(entry.fields).length;
  return entry.text.length;
};

// The newest entries whose text fits the kept budget. Entries keep their
// objects (talos's resend relies on an unchanged entry staying the same object).
const keepNewestWithinTextBudget = (entries: SessionEntry[]): SessionEntry[] => {
  let keptText = 0;
  let firstKeptIndex = entries.length;
  while (firstKeptIndex > 0 && keptText + entryTextLength(entries[firstKeptIndex - 1]) <= LIMITS.maxKeptEntryTextLength) {
    firstKeptIndex -= 1;
    keptText += entryTextLength(entries[firstKeptIndex]);
  }
  return firstKeptIndex === 0 ? entries : entries.slice(firstKeptIndex);
};

// Entries arrive again when a tool ends, or after a reconnect: the newer copy
// replaces the older. All are kept in conversation order, newest last.
export const mergeSessionEntries = (keptEntries: SessionEntry[], newEntries: SessionEntry[], maxKept: number): SessionEntry[] => {
  const entryById = new Map(keptEntries.map((entry) => [entry.entryId, entry]));
  newEntries.filter(hasEntryId).forEach((entry) => entryById.set(entry.entryId, entry));
  const inConversationOrder = [...entryById.values()].sort((first, second) => first.position - second.position);
  // Markers are capped first, so ones the cap drops don't take real entries' places.
  return keepNewestWithinTextBudget(capDroppedMarkers(inConversationOrder, LIMITS.maxDroppedKept).slice(-maxKept));
};

