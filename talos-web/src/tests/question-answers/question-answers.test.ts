import { expect, test } from "bun:test";
import { EMPTY_DRAFT, answersFrom, toggleChoice, typeAnswer } from "../../question-answers";

const one = { question: "Which?", header: "", options: [{ label: "A", description: "" }, { label: "B", description: "" }], multiSelect: false };
const several = { ...one, multiSelect: true };

test("a question with one answer takes the latest option or words; one with several takes them all", () => {
  expect(toggleChoice({ choices: [0], text: "" }, one, 1)).toEqual({ choices: [1], text: "" });
  expect(toggleChoice({ choices: [], text: "mine" }, one, 1)).toEqual({ choices: [1], text: "" });
  expect(typeAnswer({ choices: [1], text: "" }, one, "mine")).toEqual({ choices: [], text: "mine" });
  expect(typeAnswer({ choices: [1], text: "" }, one, " ")).toEqual({ choices: [1], text: " " });
  expect(toggleChoice({ choices: [0], text: "mine" }, several, 1)).toEqual({ choices: [0, 1], text: "mine" });
  expect(typeAnswer({ choices: [0], text: "" }, several, "mine")).toEqual({ choices: [0], text: "mine" });
  expect(toggleChoice({ choices: [0, 1], text: "" }, several, 0)).toEqual({ choices: [1], text: "" });
});

test("there are no answers until every question has one", () => {
  expect(answersFrom([one, several], [{ choices: [0], text: "" }, EMPTY_DRAFT])).toBeNull();
  expect(answersFrom([one], [{ choices: [], text: "  " }])).toBeNull();
  expect(answersFrom([one, several], [{ choices: [], text: " mine " }, { choices: [1], text: " " }])).toEqual([{ choices: [], text: "mine" }, { choices: [1] }]);
});
