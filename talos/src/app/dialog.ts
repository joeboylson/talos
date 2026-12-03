// The app's one kind of pop-up: what a question is about, the question, then
// its choices or a box to type in, once everything above them has been read.
import { BoxRenderable, InputRenderable, RGBA, TextRenderable, type CliRenderer, type KeyEvent } from "@opentui/core";
import type { TextStyles } from "../screen-text";
import { linesLeft, readOn, shownLines, startReading, type Reading } from "./reading";

// Fits the warnings' own lines.
const MAX_WIDTH = 82;
// Its border and the space inside it, across and down, and the gap above the choices.
const FRAME_WIDTH = 4;
const FRAME_HEIGHT = 2;
const GAP = 1;
const MIN_BODY_ROWS = 1;
const MAX_CHOICE_ROWS = 10;
const TEXT_ROWS = 2;
const WHEEL_LINES = 3;
const ABOVE_EVERYTHING = 10;

export type DialogChoice = { label: string; hint?: string };
export type Question = { details: string; message: string; hasReadDetails: boolean } & (
  | { kind: "choice"; choices: readonly DialogChoice[]; initial: number }
  | { kind: "text"; initialValue: string; problemWith: (typed: string) => string | null }
);
// The choice's position, or the text typed. null: backed out.
export type DialogAnswer = number | string | null;

type Open = { question: Question; reading: Reading; picked: number; problem: string | null; answer: (answer: DialogAnswer) => void };

export const createDialog = (renderer: CliRenderer, { plain, quiet, lineOf, styled }: TextStyles) => {
  const overlay = new BoxRenderable(renderer, {
    position: "absolute",
    left: 0,
    top: 0,
    width: "100%",
    height: "100%",
    zIndex: ABOVE_EVERYTHING,
    alignItems: "center",
    justifyContent: "center",
    visible: false,
  });
  const panel = new BoxRenderable(renderer, { border: true, borderStyle: "rounded", borderColor: quiet, paddingLeft: 1, paddingRight: 1, backgroundColor: RGBA.defaultBackground(), flexDirection: "column" });
  const body = new TextRenderable(renderer, { content: "", fg: plain, wrapMode: "none", flexShrink: 0 });
  const footer = new BoxRenderable(renderer, { flexShrink: 0, marginTop: GAP });
  const input = new InputRenderable(renderer, { textColor: plain, focusedTextColor: plain, visible: false });
  [body, footer, input].forEach((part) => panel.add(part));
  overlay.add(panel);
  renderer.root.add(overlay);

  let open: Open | null = null;
  let focusedBefore: typeof renderer.currentFocusedRenderable = null;

  const panelWidth = () => Math.max(FRAME_WIDTH + 1, Math.min(MAX_WIDTH, renderer.width));
  const footerRowsFor = (question: Question) => {
    const spare = renderer.height - FRAME_HEIGHT - GAP - MIN_BODY_ROWS;
    const wanted = question.kind === "text" ? TEXT_ROWS : Math.min(question.choices.length, MAX_CHOICE_ROWS);
    return Math.max(1, Math.min(wanted, Math.max(1, Math.floor(spare / 2))));
  };
  const read = (question: Question): Reading =>
    startReading(question, {
      width: panelWidth() - FRAME_WIDTH,
      rows: Math.max(MIN_BODY_ROWS, renderer.height - FRAME_HEIGHT - GAP - footerRowsFor(question)),
    });

  const finish = (answer: DialogAnswer) => {
    const closing = open;
    if (!closing) return;
    open = null;
    if (renderer.isDestroyed) return closing.answer(answer);
    overlay.visible = false;
    input.blur();
    if (focusedBefore && !focusedBefore.isDestroyed) focusedBefore.focus();
    focusedBefore = null;
    closing.answer(answer);
  };

  // As many as fit, around the one picked.
  const choiceLines = ({ choices }: Extract<Question, { kind: "choice" }>, picked: number, rows: number) => {
    const first = Math.max(0, Math.min(choices.length - rows, picked - Math.floor(rows / 2)));
    return choices.slice(first, first + rows).map(({ label, hint }, index) => {
      const at = first + index;
      const line = lineOf([{ text: at === picked ? "› " : "  " }, { text: label, isBold: at === picked }, ...(hint ? [{ text: `  ${hint}`, isDim: true }] : [])]);
      line.onMouseDown = () => finish(at);
      return line;
    });
  };

  const draw = () => {
    if (!open) return;
    const { question, reading, picked, problem } = open;
    const footerRows = footerRowsFor(question);
    const shown = shownLines(reading);
    panel.width = panelWidth();
    panel.height = shown.length + GAP + footerRows + FRAME_HEIGHT;
    body.content = styled([{ text: shown.join("\n") }]);
    body.height = shown.length;
    footer.getChildren().forEach((child) => child.destroyRecursively());
    const isTyping = question.kind === "text" && reading.hasRead;
    input.visible = isTyping;
    if (isTyping) {
      if (!input.focused) input.focus();
      footer.visible = problem !== null;
      if (problem !== null) footer.add(lineOf([{ text: problem, color: "red" }]));
      return;
    }
    footer.visible = true;
    if (!reading.hasRead) return void footer.add(lineOf([{ text: `↓ ${linesLeft(reading)} more to read`, color: "yellow" }]));
    if (question.kind === "choice") choiceLines(question, picked, footerRows).forEach((line) => footer.add(line));
  };

  const scroll = (by: number) => {
    if (!open) return;
    open = { ...open, reading: readOn(open.reading, by) };
    draw();
  };
  panel.onMouseScroll = (event) => scroll(event.scroll?.direction === "up" ? -WHEEL_LINES : WHEEL_LINES);

  const submitTyped = () => {
    if (open?.question.kind !== "text") return;
    const problem = open.question.problemWith(input.value);
    if (problem === null) return finish(input.value);
    open = { ...open, problem };
    draw();
  };

  // Every key is the pop-up's while it's open, but for what's typed in its box.
  const takeKey = (key: KeyEvent): void => {
    if (!open) return;
    const { question, reading, picked } = open;
    const isTyping = question.kind === "text" && reading.hasRead;
    const isEnter = key.name === "return" || key.name === "kpenter";
    const isOurs = !isTyping || isEnter || key.name === "escape" || (key.ctrl && key.name === "c") || key.name === "pageup" || key.name === "pagedown";
    if (!isOurs) return;
    key.preventDefault();
    if (key.name === "escape" || (key.ctrl && key.name === "c")) return finish(null);
    if (key.name === "pageup") return scroll(-reading.rows);
    if (key.name === "pagedown") return scroll(reading.rows);
    if (!reading.hasRead) {
      if (key.name === "down" || key.name === "space" || isEnter) scroll(key.name === "down" ? 1 : reading.rows);
      if (key.name === "up") scroll(-1);
      return;
    }
    if (isEnter) return question.kind === "text" ? submitTyped() : finish(picked);
    if (question.kind !== "choice" || (key.name !== "up" && key.name !== "down")) return;
    open = { ...open, picked: Math.max(0, Math.min(question.choices.length - 1, picked + (key.name === "up" ? -1 : 1))) };
    draw();
  };

  return {
    isOpen: () => open !== null,
    takeKey,
    // Only one at a time: each is answered before the next is asked.
    ask: (question: Question): Promise<DialogAnswer> =>
      new Promise((answer) => {
        focusedBefore = renderer.currentFocusedRenderable;
        focusedBefore?.blur();
        input.value = question.kind === "text" ? question.initialValue : "";
        open = { question, reading: read(question), picked: question.kind === "choice" ? question.initial : 0, problem: null, answer };
        overlay.visible = true;
        draw();
      }),
    // Wrapped again for the new size. Not all read yet: from the top again.
    resize: () => {
      if (!open) return;
      open = { ...open, reading: read({ ...open.question, hasReadDetails: open.reading.hasRead }) };
      draw();
    },
    cancel: () => finish(null),
  };
};
