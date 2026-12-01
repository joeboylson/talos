// What's picked and typed so far on a card of Claude's questions, and the
// answers it makes.
import type { AskedQuestion, QuestionAnswer } from "talos-shared";

export type AnswerDraft = { choices: number[]; text: string };
export const EMPTY_DRAFT: AnswerDraft = { choices: [], text: "" };

// A question with one answer takes the latest option or text in place of the
// other. Clicking a picked option takes it back.
export const toggleChoice = ({ choices, text }: AnswerDraft, { multiSelect }: AskedQuestion, choice: number): AnswerDraft => {
  if (choices.includes(choice)) return { choices: choices.filter((picked) => picked !== choice), text };
  return multiSelect ? { choices: [...choices, choice], text } : { choices: [choice], text: "" };
};
export const typeAnswer = ({ choices }: AnswerDraft, { multiSelect }: AskedQuestion, text: string): AnswerDraft => ({
  choices: multiSelect || !text.trim() ? choices : [],
  text,
});

// Null until every question has an answer.
export const answersFrom = (questions: readonly AskedQuestion[], drafts: readonly AnswerDraft[]): QuestionAnswer[] | null => {
  const answers = questions.map((_, index): QuestionAnswer => {
    const { choices, text } = drafts[index] ?? EMPTY_DRAFT;
    return { choices, ...(text.trim() && { text: text.trim() }) };
  });
  return answers.every(({ choices, text }) => choices.length > 0 || text !== undefined) ? answers : null;
};
