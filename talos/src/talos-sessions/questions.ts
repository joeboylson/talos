// Claude Code's own questions (its AskUserQuestion tool). They come as a
// permission question, and the answers go back in the call's input.
import { removeControlCharacters } from "./clean";
import { COPIED_LIMITS as LIMITS } from "./limits";

export const QUESTIONS_TOOL = "AskUserQuestion";

export type AskedQuestion = { question: string; header: string; options: { label: string; description: string }[]; multiSelect: boolean };
// choices: the options picked, by position. text: an answer in the person's own words.
export type QuestionAnswer = { choices: number[]; text?: string };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isList = (value: unknown, maxLength: number): value is unknown[] => Array.isArray(value) && value.length > 0 && value.length <= maxLength;
const shownText = (value: unknown): string => (typeof value === "string" ? removeControlCharacters(value).slice(0, LIMITS.maxQuestionTextLength) : "");

// The questions as they're shown, cut to size, or null if any can't be: part
// of them would get only part of an answer.
export const readAskedQuestions = (value: unknown): AskedQuestion[] | null => {
  if (!isList(value, LIMITS.maxAskedQuestions)) return null;
  const questions = value.map((asked): AskedQuestion | null => {
    if (!isRecord(asked) || !isList(asked.options, LIMITS.maxQuestionOptions)) return null;
    const options = asked.options.map((option) => (isRecord(option) ? { label: shownText(option.label), description: shownText(option.description) } : { label: "", description: "" }));
    const question = shownText(asked.question);
    const canShow = question.trim() !== "" && options.every(({ label }) => label.trim() !== "");
    return canShow ? { question, header: shownText(asked.header), options, multiSelect: asked.multiSelect === true } : null;
  });
  return questions.every((question) => question !== null) ? questions : null;
};

// Every question needs an answer: one option or the person's own words, or any
// number of both when it takes several.
const isAnswer = (value: unknown, { options, multiSelect }: AskedQuestion): value is QuestionAnswer => {
  if (!isRecord(value) || !Array.isArray(value.choices)) return false;
  const { choices, text } = value;
  const areChoices = new Set(choices).size === choices.length && choices.every((choice) => Number.isInteger(choice) && choice >= 0 && choice < options.length);
  const isText = text === undefined || (typeof text === "string" && text.trim() !== "" && text.length <= LIMITS.maxOwnAnswerLength);
  const count = choices.length + (text === undefined ? 0 : 1);
  return areChoices && isText && (multiSelect ? count >= 1 : count === 1);
};

// The call's input with its answers, as Claude Code takes them: each
// question's own text with what was picked, or null if they don't fit. The
// labels come from the call itself, whole, never from whoever answered.
export const withAnswers = (input: unknown, answers: unknown): Record<string, unknown> | null => {
  if (!isRecord(input) || !Array.isArray(answers)) return null;
  const questions = readAskedQuestions(input.questions);
  if (!questions || answers.length !== questions.length || !questions.every((question, index) => isAnswer(answers[index], question))) return null;
  const asked = input.questions as { question: string; options: { label: string }[] }[];
  const answered = asked.map(({ question, options }, index) => {
    const { choices, text } = answers[index] as QuestionAnswer;
    const picked = options.filter((_, at) => choices.includes(at)).map(({ label }) => label);
    return [question, [...picked, ...(text === undefined ? [] : [text.trim()])].join(", ")];
  });
  return { ...input, answers: Object.fromEntries(answered) };
};
