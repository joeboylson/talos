// Draws attach (see attach-view.ts) with OpenTUI: the conversation, what
// waits on the person, a box to type in, and a status line. It only draws and
// reports keys; attach.ts decides what they do.
import {
  BoxRenderable,
  MarkdownRenderable,
  RGBA,
  ScrollBoxRenderable,
  StyledText,
  SyntaxStyle,
  TextAttributes,
  TextRenderable,
  TextareaRenderable,
  type CliRenderer,
  type KeyEvent,
} from "@opentui/core";
import { isSmall, type Block, type Part, type PartColor, type PendingMessage } from "./attach-view";

// Beyond this many blocks the oldest go, so a long stay doesn't use ever more memory.
const MAX_BLOCKS = 1000;
const MAX_INPUT_LINES = 6;
const BUBBLE_WIDTH = "80%";
const PENDING = " ◌ ";
const SEND_NOW = " send now ";
// Room in the border for the sending mark, even around one letter.
const MIN_BUBBLE_WIDTH = 8;

// The terminal's own colors, so it suits any theme; none with NO_COLOR.
const ANSI_INDEX: Record<PartColor, number> = { red: 1, green: 2, yellow: 3, blue: 4, cyan: 6 };
const ANSI_GRAY = 8;
const ANSI_MAGENTA = 5;
const HEADING_LEVELS = [1, 2, 3, 4, 5, 6];
// Selected text if the terminal doesn't say its colors: dark on light gray,
// which shows on both light and dark backgrounds.
const FALLBACK_SELECTION = { background: 7, text: 0 };

export type AttachKeys = {
  onSubmit: (text: string) => void;
  onInterrupt: () => void;
  onLeave: () => void;
  onMenu: () => void;
  onSendNow: (id: string) => void;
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

  const syntaxStyle = SyntaxStyle.fromStyles(
    {
      default: { fg: plain },
      ...Object.fromEntries(HEADING_LEVELS.map((level) => [`markup.heading.${level}`, { fg: plain, bold: true }])),
      "markup.strong": { bold: true },
      "markup.italic": { italic: true },
      "markup.strikethrough": { strikethrough: true },
      "markup.raw": { fg: colorOf("yellow") },
      "markup.quote": { fg: quiet },
      "markup.link": { underline: true },
      "markup.link.label": { underline: true },
      "markup.link.url": { fg: quiet },
      conceal: { fg: quiet },
      comment: { fg: quiet },
      string: { fg: colorOf("green") },
      number: { fg: colorOf("yellow") },
      constant: { fg: colorOf("yellow") },
      function: { fg: colorOf("blue") },
      type: { fg: colorOf("cyan") },
      keyword: { fg: isColored ? RGBA.fromIndex(ANSI_MAGENTA) : plain },
    },
    renderer.nativeScene,
  );
  // Markdown, its marks hidden and each code block in a frame with its language.
  const markdownOf = (content: string) =>
    new MarkdownRenderable(renderer, {
      content,
      syntaxStyle,
      fg: plain,
      conceal: true,
      tableOptions: { widthMode: "content", borderColor: quiet },
      renderBlock: (block, { defaultRender }) => {
        if (block.kind !== "code") return undefined;
        const code = defaultRender();
        if (!code) return undefined;
        const frame = new BoxRenderable(renderer, {
          border: true,
          borderStyle: "rounded",
          borderColor: quiet,
          paddingLeft: 1,
          paddingRight: 1,
          ...(block.lang && { title: ` ${block.lang} ` }),
        });
        frame.add(code);
        return frame;
      },
    });

  const conversation = new ScrollBoxRenderable(renderer, {
    flexGrow: 1,
    minHeight: 0,
    paddingLeft: 1,
    paddingRight: 1,
    stickyScroll: true,
    stickyStart: "bottom",
    verticalScrollbarOptions: { visible: false },
  });
  // A click here would take the focus from the message box. Set afterwards,
  // since a scroll box turns it back on as it's made.
  conversation.focusable = false;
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
  // The waiting message picked with Tab, to send it now with Enter. The focus
  // stays in the box, so typing anything else goes on there.
  let pending: readonly PendingMessage[] = [];
  let pickedId: string | null = null;
  const pick = (id: string | null) => {
    pickedId = id;
    input.showCursor = id === null;
    drawPending();
  };
  const pickNext = () => {
    const ids = pending.flatMap(({ id }) => (id ? [id] : []));
    pick(ids[pickedId === null ? 0 : ids.indexOf(pickedId) + 1] ?? null);
  };
  const sendNow = (id: string) => {
    pick(null);
    keys.onSendNow(id);
  };
  const actionFor = (key: KeyEvent): (() => void) | null => {
    if (key.name === "tab" && pending.some(({ id }) => id)) return pickNext;
    if (pickedId !== null) {
      const id = pickedId;
      if (key.name === "return" || key.name === "kpenter") return () => sendNow(id);
      if (key.name === "escape") return () => pick(null);
      if (key.name !== "pageup" && key.name !== "pagedown") pick(null);
    }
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

  // OpenTUI's own swap doesn't show: a terminal's default text color, used as
  // a background, is just its normal background. So the real colors are swapped.
  renderer.setSelectionColors(RGBA.fromIndex(FALLBACK_SELECTION.background), RGBA.fromIndex(FALLBACK_SELECTION.text));
  void renderer
    .getPalette()
    .then(({ defaultForeground, defaultBackground }) => {
      if (!renderer.isDestroyed && defaultForeground && defaultBackground) renderer.setSelectionColors(defaultForeground, defaultBackground);
    })
    // Only the fallback colors are lost.
    .catch(() => {});

  const bubble = (markdown: string, color: RGBA, { imageCount = 0, mark }: { imageCount?: number; mark?: string } = {}) => {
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
    if (markdown) box.add(markdownOf(markdown));
    if (imageCount > 0) box.add(textOf([{ text: `[${imageCount} image${imageCount === 1 ? "" : "s"}]`, isDim: true }]));
    return box;
  };
  const draw = (block: Block, isAfterSmall: boolean) => {
    if (block.look === "person") return bubble(block.markdown, colorOf("cyan"), { imageCount: block.imageCount });
    const box = new BoxRenderable(renderer, { flexShrink: 0, marginTop: isSmall(block) && isAfterSmall ? 0 : 1, paddingLeft: isSmall(block) ? 1 : 0 });
    box.add("markdown" in block ? markdownOf(block.markdown) : textOf(block.parts));
    return box;
  };
  const sendNowButton = (id: string) => {
    const isPicked = id === pickedId;
    const button = new TextRenderable(renderer, {
      content: SEND_NOW,
      fg: plain,
      attributes: isPicked ? TextAttributes.INVERSE : TextAttributes.DIM,
      alignSelf: "flex-end",
      selectable: false,
    });
    button.onMouseDown = () => sendNow(id);
    return button;
  };
  const drawPending = () => {
    sending.getChildren().forEach((child) => child.destroyRecursively());
    pending.forEach(({ text, id, problem }) => {
      sending.add(problem ? bubble(text, colorOf("red")) : bubble(text, quiet, { mark: PENDING }));
      if (id) sending.add(sendNowButton(id));
      if (!problem) return;
      const why = textOf([{ text: `✗ ${problem}`, color: "red" }]);
      why.alignSelf = "flex-end";
      sending.add(why);
    });
  };

  let drawn: BoxRenderable[] = [];
  let isLastSmall = false;
  return {
    input,
    // ids: one for each block that can be removed later, in the same order.
    addBlocks: (blocks: readonly Block[], ids: readonly string[] = []) => {
      blocks.forEach((block, index) => {
        const box = draw(block, isLastSmall);
        const id = ids[index];
        if (id !== undefined) box.id = id;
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
    removeBlock: (id: string) => {
      const box = drawn.find((one) => one.id === id);
      if (!box) return;
      drawn = drawn.filter((kept) => kept !== box);
      box.destroyRecursively();
    },
    showPending: (next: readonly PendingMessage[]) => {
      pending = next;
      // The one picked may have gone in.
      pick(next.some(({ id }) => id === pickedId) ? pickedId : null);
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
