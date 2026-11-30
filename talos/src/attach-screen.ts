// Draws attach (see attach-view.ts) with OpenTUI: the conversation, what
// waits on the person, a box to type in, and a status line. It only draws and
// reports keys; attach.ts decides what they do.
import { BoxRenderable, RGBA, ScrollBoxRenderable, StyledText, TextAttributes, TextRenderable, TextareaRenderable, type CliRenderer, type KeyEvent } from "@opentui/core";
import { isSmall, type Block, type Part, type PartColor, type SentMessage } from "./attach-view";

// Beyond this many blocks the oldest go, so a long stay doesn't use ever more memory.
const MAX_BLOCKS = 1000;
const MAX_INPUT_LINES = 6;
const BUBBLE_WIDTH = "80%";
const SENDING = " ◌ ";
// Room in the border for the sending mark, even around one letter.
const MIN_BUBBLE_WIDTH = 8;

// The terminal's own colors, so it suits any theme; none with NO_COLOR.
const ANSI_INDEX: Record<PartColor, number> = { red: 1, green: 2, yellow: 3, blue: 4, cyan: 6 };
const ANSI_GRAY = 8;

export type AttachKeys = {
  onSubmit: (text: string) => void;
  onInterrupt: () => void;
  onLeave: () => void;
  onMenu: () => void;
};

export const createAttachScreen = (renderer: CliRenderer, keys: AttachKeys, isColored: boolean) => {
  const plain = RGBA.defaultForeground();
  const colorOf = (color: PartColor) => (isColored ? RGBA.fromIndex(ANSI_INDEX[color]) : plain);
  const quiet = isColored ? RGBA.fromIndex(ANSI_GRAY) : plain;
  const styled = (parts: readonly Part[]) =>
    new StyledText(
      parts.map(({ text, color, isBold, isDim }) => ({
        __isChunk: true as const,
        text,
        fg: color ? colorOf(color) : plain,
        attributes: (isBold ? TextAttributes.BOLD : 0) | (isDim ? TextAttributes.DIM : 0),
      })),
    );
  const textOf = (parts: readonly Part[]) => new TextRenderable(renderer, { content: styled(parts), fg: plain, wrapMode: "word" });

  const conversation = new ScrollBoxRenderable(renderer, {
    flexGrow: 1,
    minHeight: 0,
    paddingLeft: 1,
    paddingRight: 1,
    stickyScroll: true,
    stickyStart: "bottom",
    verticalScrollbarOptions: { visible: false },
  });
  // Always last, so what's still being sent stays below the conversation.
  const sending = new BoxRenderable(renderer, { flexShrink: 0 });
  conversation.add(sending);

  const asking = new BoxRenderable(renderer, { flexShrink: 0, paddingLeft: 2, paddingRight: 2, visible: false });
  const askingText = textOf([]);
  asking.add(askingText);

  const inputFrame = new BoxRenderable(renderer, { border: true, borderStyle: "rounded", borderColor: quiet, flexShrink: 0, marginTop: 1, paddingLeft: 1, paddingRight: 1 });
  const status = new BoxRenderable(renderer, { flexShrink: 0, height: 1, paddingLeft: 2, paddingRight: 2, overflow: "hidden" });
  const statusText = new TextRenderable(renderer, { content: "", fg: plain, wrapMode: "none", truncate: true });
  status.add(statusText);

  // What was sent, oldest first, and which one is in the box (its length: none).
  let history: readonly string[] = [];
  let historyAt = 0;
  const submit = () => {
    const text = input.plainText;
    if (!text.trim()) return;
    history = [...history, text];
    historyAt = history.length;
    input.setText("");
    keys.onSubmit(text);
  };
  const input: TextareaRenderable = new TextareaRenderable(renderer, {
    minHeight: 1,
    maxHeight: MAX_INPUT_LINES,
    wrapMode: "word",
    textColor: plain,
    focusedTextColor: plain,
    keyBindings: [
      { name: "return", action: "submit" },
      { name: "kpenter", action: "submit" },
      { name: "return", shift: true, action: "newline" },
      { name: "return", meta: true, action: "newline" },
    ],
    onSubmit: submit,
  });
  inputFrame.add(input);
  [conversation, asking, inputFrame, status].forEach((part) => renderer.root.add(part));
  input.focus();

  const setDraft = (text: string) => {
    input.setText(text);
    input.gotoBufferEnd();
  };
  // Up and down go through what was sent, unless something else is typed.
  const canBrowse = () => input.plainText === (history[historyAt] ?? "");
  const browse = (step: number) => {
    historyAt = Math.max(0, Math.min(history.length, historyAt + step));
    setDraft(history[historyAt] ?? "");
  };
  const actionFor = (key: KeyEvent): (() => void) | null => {
    if (key.ctrl && key.name === "c") return keys.onInterrupt;
    if (key.ctrl && key.name === "p") return keys.onMenu;
    if (key.ctrl && key.name === "d" && input.plainText === "") return keys.onLeave;
    if (key.name === "pageup") return () => conversation.scrollBy(-0.5, "viewport");
    if (key.name === "pagedown") return () => conversation.scrollBy(0.5, "viewport");
    const hasModifier = key.ctrl || key.shift || key.meta;
    if (key.name === "up" && !hasModifier && history.length > 0 && canBrowse()) return () => browse(-1);
    if (key.name === "down" && !hasModifier && historyAt < history.length && canBrowse()) return () => browse(1);
    return null;
  };
  renderer.keyInput.on("keypress", (key) => {
    const act = actionFor(key);
    if (!act) return;
    key.preventDefault();
    act();
  });
  // The mouse scrolls the conversation, so the terminal can't select text
  // itself. Selected text is copied through the terminal, over SSH too.
  renderer.on("selection", (selection: { getSelectedText: () => string }) => {
    const text = selection.getSelectedText();
    if (text) renderer.copyToClipboardOSC52(text);
  });

  const bubble = (parts: readonly Part[], color: RGBA, mark?: string) => {
    const box = new BoxRenderable(renderer, {
      alignSelf: "flex-end",
      flexShrink: 0,
      minWidth: MIN_BUBBLE_WIDTH,
      maxWidth: BUBBLE_WIDTH,
      marginTop: 1,
      paddingLeft: 1,
      paddingRight: 1,
      border: true,
      borderStyle: "rounded",
      borderColor: color,
      ...(mark && { bottomTitle: mark, bottomTitleAlignment: "right" as const }),
    });
    box.add(textOf(parts));
    return box;
  };
  const draw = (block: Block, isAfterSmall: boolean) => {
    if (block.look === "person") return bubble(block.parts, colorOf("cyan"));
    const box = new BoxRenderable(renderer, { flexShrink: 0, marginTop: isSmall(block) && isAfterSmall ? 0 : 1, paddingLeft: isSmall(block) ? 1 : 0 });
    box.add(textOf(block.parts));
    return box;
  };

  let drawn: BoxRenderable[] = [];
  let isLastSmall = false;
  return {
    input,
    addBlocks: (blocks: readonly Block[]) => {
      blocks.forEach((block) => {
        const box = draw(block, isLastSmall);
        conversation.insertBefore(box, sending);
        drawn.push(box);
        isLastSmall = isSmall(block);
      });
      // Not while reading further up, or what's being read would move.
      const isAtEnd = conversation.scrollTop + conversation.viewport.height >= conversation.scrollHeight;
      if (drawn.length <= MAX_BLOCKS || !isAtEnd) return;
      drawn.slice(0, -MAX_BLOCKS).forEach((box) => box.destroyRecursively());
      drawn = drawn.slice(-MAX_BLOCKS);
    },
    showSent: (sent: readonly SentMessage[]) => {
      sending.getChildren().forEach((box) => box.destroyRecursively());
      sent.forEach(({ text, problem }) => {
        sending.add(problem ? bubble([{ text }], colorOf("red")) : bubble([{ text }], quiet, SENDING));
        if (!problem) return;
        const why = textOf([{ text: `✗ ${problem}`, color: "red" }]);
        why.alignSelf = "flex-end";
        sending.add(why);
      });
    },
    showAsking: (parts: readonly Part[]) => {
      askingText.content = styled(parts);
      asking.visible = parts.length > 0;
    },
    showStatus: (parts: readonly Part[]) => {
      statusText.content = styled(parts);
    },
    // Puts a message that wasn't sent back in the box, before what's typed.
    giveBack: (text: string) => setDraft(input.plainText.trim() ? `${text}\n\n${input.plainText}` : text),
    scrollToEnd: () => conversation.scrollTo(Infinity),
  };
};
