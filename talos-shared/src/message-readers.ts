import { LISTING_PROBLEMS, START_PROBLEMS, isSubfolderName, readFolderPlace } from "./folder-place";
import { readFolderList, readRecentFolderList } from "./folders";
import { isIdentifierName, isImageId } from "./identifiers";
import type { ImageAnswer, MachineToServer, PageToServer, PlaceAnswer, ServerToMachine } from "./messages";
import { readSentImages, readSessionEntries, readSessionList } from "./sessions";
import { readHandoffSettings } from "./handoff";
import { LIMITS } from "./limits";
import { readLoopChange } from "./loops";
import { isReplyLevel } from "./reply-length";
import { readQuestionAnswers, type QuestionAnswer } from "./questions";

// Every message is read field by field before anything acts on it. A message
// that's wrong in any way is dropped whole: one bad field must never crash a
// side or slip through as the wrong type.


const fieldOf = (message: object, field: string): unknown => Reflect.get(message, field);

const isShortText = (value: unknown, maxLength: number): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= maxLength;

const readText = (value: unknown): string | null =>
  typeof value === "string" && value.length <= LIMITS.maxSentTextLength ? value : null;

// An answer to an output names it by id and picks a choice by its position.
const readAnswer = (message: object): { outputId: string; choice: number } | null => {
  const outputId = fieldOf(message, "outputId");
  const choice = fieldOf(message, "choice");
  const isChoice = Number.isInteger(choice) && Number(choice) >= 0 && Number(choice) < LIMITS.maxDecisionChoices;
  return isShortText(outputId, LIMITS.maxIdTextLength) && isChoice ? { outputId, choice: Number(choice) } : null;
};

const readPermissionAnswer = (message: object): { toolUseId: string; isAllowed: boolean } | null => {
  const toolUseId = fieldOf(message, "toolUseId");
  const isAllowed = fieldOf(message, "isAllowed");
  return isShortText(toolUseId, LIMITS.maxIdTextLength) && typeof isAllowed === "boolean" ? { toolUseId, isAllowed } : null;
};

const readQuestionsAnswer = (message: object): { toolUseId: string; answers: QuestionAnswer[] } | null => {
  const toolUseId = fieldOf(message, "toolUseId");
  const answers = readQuestionAnswers(fieldOf(message, "answers"));
  return isShortText(toolUseId, LIMITS.maxIdTextLength) && answers ? { toolUseId, answers } : null;
};

const readRequestId = (message: object): string | null => {
  const requestId = fieldOf(message, "requestId");
  return isShortText(requestId, LIMITS.maxIdTextLength) ? requestId : null;
};

// Only shapes and sizes: whoever handles it checks the place's names, so a
// bad one gets "invalid" back rather than no answer.
const readSubfoldersQuery = (message: object) => {
  const place = readFolderPlace(fieldOf(message, "place"));
  const requestId = readRequestId(message);
  const [search, after, isAhead] = ["search", "after", "isAhead"].map((field) => fieldOf(message, field));
  const isTextOrMissing = (value: unknown, maxLength: number): value is string | undefined => value === undefined || (typeof value === "string" && value.length <= maxLength);
  if (!place || !requestId || !isTextOrMissing(search, LIMITS.maxSubfolderSearchLength) || !isTextOrMissing(after, LIMITS.maxSubfolderNameLength)) return null;
  return { place, requestId, ...(search && { search }), ...(after && { after }), ...(isAhead === true && { isAhead: true as const }) };
};

const readPlaceAnswer = (message: object, type: unknown): PlaceAnswer | null => {
  const requestId = readRequestId(message);
  if (!requestId) return null;
  const problem = fieldOf(message, "problem");
  if (type === "subfolders") {
    const [names, hasMore] = ["names", "hasMore"].map((field) => fieldOf(message, field));
    // Names or a problem, never both.
    if (problem !== undefined) {
      const known = LISTING_PROBLEMS.find((candidate) => candidate === problem);
      return known && names === undefined ? { type, requestId, problem: known } : null;
    }
    const areNames = Array.isArray(names) && names.length <= LIMITS.maxSubfoldersListed && names.every((name) => typeof name === "string" && isSubfolderName(name));
    return areNames && typeof hasMore === "boolean" ? { type, requestId, names, hasMore } : null;
  }
  if (type === "session-started") {
    const sessionName = fieldOf(message, "sessionName");
    return isIdentifierName(sessionName) ? { type, requestId, sessionName } : null;
  }
  if (type !== "start-failed") return null;
  const known = START_PROBLEMS.find((candidate) => candidate === problem);
  return known ? { type, requestId, problem: known } : null;
};

const readImageQuery = (message: object): { sessionName: string; imageId: string; requestId: string } | null => {
  const sessionName = fieldOf(message, "sessionName");
  const imageId = fieldOf(message, "imageId");
  const requestId = readRequestId(message);
  return isIdentifierName(sessionName) && isImageId(imageId) && requestId ? { sessionName, imageId, requestId } : null;
};

// An image or a problem, never both.
const readImageAnswer = (message: object): ImageAnswer | null => {
  const requestId = readRequestId(message);
  const [image, problem] = ["image", "problem"].map((field) => fieldOf(message, field));
  if (!requestId) return null;
  if (problem !== undefined) return image === undefined && isShortText(problem, LIMITS.maxMachineErrorLength) ? { type: "image", requestId, problem } : null;
  const read = readSentImages([image])?.[0];
  return read ? { type: "image", requestId, image: read } : null;
};

const typeOf = (value: unknown): { message: object; type: unknown } | null =>
  typeof value === "object" && value !== null ? { message: value, type: fieldOf(value, "type") } : null;

const readPageCommand = (value: unknown): PageToServer | null => {
  const read = typeOf(value);
  if (!read) return null;
  const { message, type } = read;
  const machineId = fieldOf(message, "machineId");
  if (type === "ping") {
    if (machineId === undefined) return { type };
    return isShortText(machineId, LIMITS.maxIdTextLength) ? { type, machineId } : null;
  }
  if (!isShortText(machineId, LIMITS.maxIdTextLength)) return null;

  if (type === "list-subfolders") {
    const query = readSubfoldersQuery(message);
    return query && { type, machineId, ...query };
  }
  if (type === "start-session") {
    const place = readFolderPlace(fieldOf(message, "place"));
    const requestId = readRequestId(message);
    const sessionName = fieldOf(message, "sessionName");
    if (!place || !requestId) return null;
    if (sessionName === undefined) return { type, machineId, place, requestId };
    return typeof sessionName === "string" && sessionName.length <= LIMITS.maxNameTextLength
      ? { type, machineId, place, sessionName, requestId }
      : null;
  }

  if (type === "read-image") {
    const query = readImageQuery(message);
    return query && { type, machineId, ...query };
  }
  if (type === "set-handoff-settings") {
    const settings = readHandoffSettings(fieldOf(message, "settings"));
    return settings && { type, machineId, settings };
  }
  const sessionName = fieldOf(message, "sessionName");
  if (!isIdentifierName(sessionName)) return null;
  if (type === "stop-session" || type === "interrupt-session" || type === "hand-off-session" || type === "stop-loop") return { type, machineId, sessionName };
  if (type === "save-loop") {
    const change = readLoopChange(fieldOf(message, "change"));
    return change && { type, machineId, sessionName, change };
  }
  if (type === "send-waiting-now") {
    const messageId = fieldOf(message, "messageId");
    return isShortText(messageId, LIMITS.maxIdTextLength) ? { type, machineId, sessionName, messageId } : null;
  }
  if (type === "answer-permission") {
    const answer = readPermissionAnswer(message);
    return answer ? { type, machineId, sessionName, ...answer } : null;
  }
  if (type === "answer-questions") {
    const answer = readQuestionsAnswer(message);
    return answer ? { type, machineId, sessionName, ...answer } : null;
  }
  if (type === "set-reply-level") {
    const level = fieldOf(message, "level");
    return isReplyLevel(level) ? { type, machineId, sessionName, level } : null;
  }
  if (type === "ask-for-output") {
    const kind = fieldOf(message, "kind");
    return isShortText(kind, LIMITS.maxNameTextLength) ? { type, machineId, sessionName, kind } : null;
  }
  if (type === "answer-output") {
    const answer = readAnswer(message);
    return answer ? { type, machineId, sessionName, ...answer } : null;
  }
  if (type !== "send-to-session") return null;
  const text = readText(fieldOf(message, "text"));
  const images = readSentImages(fieldOf(message, "images"));
  return text !== null && images ? { type, machineId, sessionName, text, images } : null;
};

const readMachineCommand = (value: unknown): ServerToMachine | null => {
  const read = typeOf(value);
  if (!read) return null;
  const { message, type } = read;

  if (type === "ping") {
    const id = fieldOf(message, "id");
    return isShortText(id, LIMITS.maxIdTextLength) ? { type, id } : null;
  }
  if (type === "machine-name") {
    const machineName = fieldOf(message, "machineName");
    return isIdentifierName(machineName) ? { type, machineName } : null;
  }
  if (type === "rename-folder") {
    const folderName = fieldOf(message, "folderName");
    const newFolderName = fieldOf(message, "newFolderName");
    const isRename = isIdentifierName(folderName) && isShortText(newFolderName, LIMITS.maxNameTextLength);
    return isRename ? { type, folderName, newFolderName } : null;
  }
  if (type === "list-subfolders") {
    const query = readSubfoldersQuery(message);
    return query && { type, ...query };
  }

  if (type === "read-image") {
    const query = readImageQuery(message);
    return query && { type, ...query };
  }
  if (type === "set-handoff-settings") {
    const settings = readHandoffSettings(fieldOf(message, "settings"));
    return settings && { type, settings };
  }
  const sessionName = fieldOf(message, "sessionName");
  if (!isIdentifierName(sessionName)) return null;
  if (type === "stop-session" || type === "interrupt-session" || type === "hand-off-session" || type === "stop-loop") return { type, sessionName };
  if (type === "save-loop") {
    const change = readLoopChange(fieldOf(message, "change"));
    return change && { type, sessionName, change };
  }
  if (type === "send-waiting-now") {
    const messageId = fieldOf(message, "messageId");
    return isShortText(messageId, LIMITS.maxIdTextLength) ? { type, sessionName, messageId } : null;
  }
  if (type === "answer-permission") {
    const answer = readPermissionAnswer(message);
    return answer ? { type, sessionName, ...answer } : null;
  }
  if (type === "answer-questions") {
    const answer = readQuestionsAnswer(message);
    return answer ? { type, sessionName, ...answer } : null;
  }
  if (type === "set-reply-level") {
    const level = fieldOf(message, "level");
    return isReplyLevel(level) ? { type, sessionName, level } : null;
  }
  if (type === "ask-for-output") {
    const kind = fieldOf(message, "kind");
    return isShortText(kind, LIMITS.maxNameTextLength) ? { type, sessionName, kind } : null;
  }
  if (type === "answer-output") {
    const answer = readAnswer(message);
    return answer ? { type, sessionName, ...answer } : null;
  }
  if (type === "start-session") {
    const place = readFolderPlace(fieldOf(message, "place"));
    const requestId = readRequestId(message);
    return place && requestId ? { type, place, sessionName, requestId } : null;
  }
  if (type !== "send-to-session") return null;
  const text = readText(fieldOf(message, "text"));
  const images = readSentImages(fieldOf(message, "images"));
  return text !== null && images ? { type, sessionName, text, images } : null;
};

// A request's id goes along when it's a short text; anything else is left off.
const withRequestId = <T extends object>(message: object, read: T): T => {
  const requestId = readRequestId(message);
  return requestId ? { ...read, requestId } : read;
};
const isSessionCommand = (read: { type: string }) =>
  ["send-to-session", "ask-for-output", "answer-output", "answer-permission", "answer-questions", "set-reply-level", "interrupt-session", "send-waiting-now", "hand-off-session", "set-handoff-settings", "save-loop", "stop-loop", "stop-session"].includes(read.type);

export const readPageToServer = (value: unknown): PageToServer | null => {
  const read = readPageCommand(value);
  return read && isSessionCommand(read) ? withRequestId(value as object, read) : read;
};

export const readServerToMachine = (value: unknown): ServerToMachine | null => {
  const read = readMachineCommand(value);
  return read && isSessionCommand(read) ? withRequestId(value as object, read) : read;
};

export const readMachineToServer = (value: unknown): MachineToServer | null => {
  const read = typeOf(value);
  if (!read) return null;
  const { message, type } = read;

  if (type === "pong") {
    const id = fieldOf(message, "id");
    return isShortText(id, LIMITS.maxIdTextLength) ? { type, id } : null;
  }
  if (type === "error") {
    const text = fieldOf(message, "message");
    return isShortText(text, LIMITS.maxMachineErrorLength) ? withRequestId(message, { type: "error" as const, message: text }) : null;
  }
  if (type === "message-returned") {
    const sessionName = fieldOf(message, "sessionName");
    const text = fieldOf(message, "text");
    const isReturned = isIdentifierName(sessionName) && isShortText(text, LIMITS.maxEntryTextLength);
    return isReturned ? withRequestId(message, { type: "message-returned" as const, sessionName, text }) : null;
  }
  if (type === "folders") {
    const folders = readFolderList(fieldOf(message, "folders"));
    return folders ? { type, folders, recentFolders: readRecentFolderList(fieldOf(message, "recentFolders")) } : null;
  }
  if (type === "sessions") {
    const sessions = readSessionList(fieldOf(message, "sessions"));
    return sessions ? { type, sessions } : null;
  }
  if (type === "image") return readImageAnswer(message);
  if (type !== "session-entries") return readPlaceAnswer(message, type);
  const sessionName = fieldOf(message, "sessionName");
  const entries = readSessionEntries(fieldOf(message, "entries"));
  return isIdentifierName(sessionName) && entries ? { type, sessionName, entries } : null;
};
