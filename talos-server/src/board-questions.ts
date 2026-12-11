// Questions from reports (a worker's or a manager's own), kept beside the
// board for its owner to answer on the page. A question that blocks shipping
// holds its task's final step until it's answered. All pure.
import { BLOCKS_SHIPPING_MARK, type BoardQuestion, type BoardRefusal } from "talos-shared";
import { DONE, taskOf, type Board } from "./talos-board";

const QUESTION_ID = /^q(\d+)$/;

// Ids are never reused: one past the highest the board has had.
const nextIdNumber = (questions: BoardQuestion[]): number =>
  Math.max(0, ...questions.flatMap((question) => {
    const digits = QUESTION_ID.exec(question.id)?.[1];
    return digits === undefined ? [] : [Number(digits)];
  })) + 1;

export type AskedAt = { task: string; step: string; from: string; atIso: string };

export const keepQuestions = (questions: BoardQuestion[], asked: string[], at: AskedAt): BoardQuestion[] => {
  const firstId = nextIdNumber(questions);
  const added = asked.map((text, index): BoardQuestion => {
    const blocksShipping = BLOCKS_SHIPPING_MARK.test(text);
    return { id: `q${firstId + index}`, ...at, text: text.replace(BLOCKS_SHIPPING_MARK, "").trim() || text, blocksShipping };
  });
  return [...questions, ...added];
};

export const openQuestions = (questions: BoardQuestion[]): BoardQuestion[] => questions.filter((question) => question.answer === undefined);

// What holds a task's step because of questions: none unless it's at its
// final step (one whose pass ends the task).
export const shippingHolds = (board: Board, questions: BoardQuestion[], taskId: string): string[] => {
  const task = taskOf(board, taskId);
  const isAtFinalStep = task !== undefined && board.workflow.steps[task.step]?.next[0] === DONE;
  if (!isAtFinalStep) return [];
  return openQuestions(questions)
    .filter((question) => question.task === taskId && question.blocksShipping)
    .map((question) => `question ${question.id} blocks shipping: ${question.text}`);
};

export const answerQuestion = (questions: BoardQuestion[], id: string, answer: string, by: string): BoardQuestion[] | { refused: BoardRefusal } => {
  const question = questions.find((each) => each.id === id);
  if (question === undefined) return { refused: { code: "unknown-question", reason: `there is no question ${id}` } };
  if (question.answer !== undefined) return { refused: { code: "answered", reason: `${id} was answered already by ${question.answeredBy}` } };
  return questions.map((each) => (each.id === id ? { ...each, answer, answeredBy: by } : each));
};
