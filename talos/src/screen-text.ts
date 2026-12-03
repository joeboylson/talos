// Text as the full-screen views draw it, in the terminal's own colors so it
// suits any theme. No colors with NO_COLOR.
import { RGBA, StyledText, TextAttributes, TextRenderable, type CliRenderer } from "@opentui/core";
import type { Part, PartColor } from "./attach-view";

const ANSI_INDEX: Record<PartColor, number> = { red: 1, green: 2, yellow: 3, blue: 4, cyan: 6 };
const ANSI_GRAY = 8;
// Selected text if the terminal doesn't say its colors: dark on light gray,
// which shows on both light and dark backgrounds.
const FALLBACK_SELECTION = { background: 7, text: 0 };

export const createTextStyles = (renderer: CliRenderer, isColored: boolean) => {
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
  // One line, cut where the screen ends.
  const lineOf = (parts: readonly Part[]) => new TextRenderable(renderer, { content: styled(parts), fg: plain, wrapMode: "none", truncate: true, height: 1 });
  return { plain, quiet, colorOf, styled, textOf, lineOf };
};
export type TextStyles = ReturnType<typeof createTextStyles>;

// The mouse scrolls, so the terminal can't select text itself. Selected text
// is copied through the terminal, over SSH too.
export const enableCopy = (renderer: CliRenderer): void => {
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
};
