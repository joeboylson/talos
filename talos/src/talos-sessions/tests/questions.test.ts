import { expect, test } from "bun:test";
import { COPIED_LIMITS } from "../limits";
import { readAskedQuestions, withAnswers } from "../questions";

const option = (label: string) => ({ label, description: `about ${label}`, preview: "left alone" });
const SIZE = { question: "Which size?", header: "Size", options: [option("Small"), option("Large")], multiSelect: false };
const COLORS = { question: "Which colors?", header: "Colors", options: [option("Red"), option("Blue"), option("Green")], multiSelect: true };
const INPUT = { questions: [SIZE, COLORS], metadata: { source: "x" } };
const answersTo = (...answers: unknown[]) => withAnswers(INPUT, answers)?.answers;

test("answers go back under each question's own text, with the rest of the call as it was", () => {
  expect(withAnswers(INPUT, [{ choices: [1] }, { choices: [2, 0], text: " and gold " }])).toEqual({
    ...INPUT,
    answers: { "Which size?": "Large", "Which colors?": "Red, Green, and gold" },
  });
  expect(answersTo({ choices: [], text: "12 mm" }, { choices: [], text: "none" })).toEqual({ "Which size?": "12 mm", "Which colors?": "none" });
});

const COLOR = { choices: [0] };
test.each([
  ["too few", [COLOR]],
  ["too many", [COLOR, COLOR, COLOR]],
  ["no answer to one", [{ choices: [] }, COLOR]],
  ["only spaces", [{ choices: [], text: "  " }, COLOR]],
  ["two options for one answer", [{ choices: [0, 1] }, COLOR]],
  ["an option and words for one answer", [{ choices: [0], text: "x" }, COLOR]],
  ["an option that isn't there", [{ choices: [2] }, COLOR]],
  ["a negative option", [{ choices: [-1] }, COLOR]],
  ["the same option twice", [COLOR, { choices: [0, 0] }]],
  ["part of an option", [{ choices: [0.5] }, COLOR]],
  ["too long", [{ choices: [], text: "x".repeat(COPIED_LIMITS.maxOwnAnswerLength + 1) }, COLOR]],
  ["not answers", ["Small", null]],
])("answers that don't fit are turned down: %s", (_name, answers) => {
  expect(withAnswers(INPUT, answers)).toBeNull();
});

test("what's shown is cut and cleaned, while the answer keeps the call's own words", () => {
  const long = "x".repeat(COPIED_LIMITS.maxQuestionTextLength + 10);
  const questions = [{ ...SIZE, question: `\u001b[2J${long}`, options: [option(long), option("Other one")] }];
  const [shown] = readAskedQuestions(questions)!;
  expect(shown!.question).toBe(`[2J${long}`.slice(0, COPIED_LIMITS.maxQuestionTextLength));
  expect(shown!.options[0]).toEqual({ label: long.slice(0, COPIED_LIMITS.maxQuestionTextLength), description: expect.any(String) });
  expect(withAnswers({ questions }, [{ choices: [0] }])!.answers).toEqual({ [questions[0]!.question]: long });
});

test.each([[undefined], [[]], [[SIZE, { ...SIZE, options: [] }]], [[{ ...SIZE, options: [{ label: " " }] }]], [[{ ...SIZE, question: "" }]], [Array(COPIED_LIMITS.maxAskedQuestions + 1).fill(SIZE)]])(
  "questions that can't all be shown aren't shown at all %#",
  (questions) => {
    expect(readAskedQuestions(questions)).toBeNull();
    expect(withAnswers({ questions }, [{ choices: [0] }])).toBeNull();
  },
);
