import { LIMITS } from "./limits";

// Claude Code's own questions, which the person answers on the page or in attach.
export type AskedQuestion = { question: string; header: string; options: { label: string; description: string }[]; multiSelect: boolean };
// One for each question, in order. choices: the options picked, by position.
// text: an answer in the person's own words. The session runner checks them
// against the questions it holds.
export type QuestionAnswer = { choices: number[]; text?: string };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown, maxLength: number): value is string => typeof value === "string" && value.length <= maxLength;
const isList = (value: unknown, maxLength: number): value is unknown[] => Array.isArray(value) && value.length > 0 && value.length <= maxLength;

// All of them, or null if any can't be read: part of them would get only part
// of an answer.
export const readAskedQuestions = (value: unknown): AskedQuestion[] | null => {
  if (!isList(value, LIMITS.maxAskedQuestions)) return null;
  const isShown = (text: unknown): text is string => isText(text, LIMITS.maxQuestionTextLength);
  const questions = value.map((asked): AskedQuestion | null => {
    if (!isRecord(asked) || !isShown(asked.question) || !isShown(asked.header) || !isList(asked.options, LIMITS.maxQuestionOptions)) return null;
    const options = asked.options.flatMap((option) => (isRecord(option) && isShown(option.label) && isShown(option.description) ? [{ label: option.label, description: option.description }] : []));
    return options.length === asked.options.length ? { question: asked.question, header: asked.header, options, multiSelect: asked.multiSelect === true } : null;
  });
  return questions.every((question) => question !== null) ? questions : null;
};

export const readQuestionAnswers = (value: unknown): QuestionAnswer[] | null => {
  if (!isList(value, LIMITS.maxAskedQuestions)) return null;
  const answers = value.map((answer): QuestionAnswer | null => {
    if (!isRecord(answer) || !Array.isArray(answer.choices) || answer.choices.length > LIMITS.maxQuestionOptions) return null;
    const { choices, text } = answer;
    if (!choices.every((choice) => Number.isInteger(choice) && choice >= 0 && choice < LIMITS.maxQuestionOptions)) return null;
    if (text === undefined) return { choices };
    return isText(text, LIMITS.maxOwnAnswerLength) ? { choices, text } : null;
  });
  return answers.every((answer) => answer !== null) ? answers : null;
};
