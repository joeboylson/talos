// Draws the app (see app-view.ts) with OpenTUI, laid out as the page is: its
// sections at the side, or at the bottom when the terminal is narrow. It only
// draws and reports clicks; app.ts decides what they do.
import { BoxRenderable, ScrollBoxRenderable, type CliRenderer } from "@opentui/core";
import type { Part } from "../attach-view";
import { LOGO } from "../marks";
import type { TextStyles } from "../screen-text";
import { SECTIONS, SECTION_TITLES, rowId, type Item, type Row, type Section } from "./app-view";

const WIDE_COLUMNS = 90;
const SIDEBAR_COLUMNS = 22;
const MAX_LOG_LINES = 1000;

export type AppShown = {
  section: Section;
  title: string;
  machineName: string;
  connection: readonly Part[];
  // What's in the middle: a list, a log or a session's chat.
  view: "list" | "log" | "chat";
  items: readonly Item[];
  chosenId: string | null;
  notice: { text: string; isProblem: boolean } | null;
  hints: string;
};
export type AppClicks = { onSection: (section: Section) => void; onRow: (row: Row) => void };

export const createAppScreen = (renderer: CliRenderer, { quiet, lineOf, textOf }: TextStyles, { onSection, onRow }: AppClicks) => {
  const scrollBox = () => {
    const box = new ScrollBoxRenderable(renderer, { flexGrow: 1, minHeight: 0, verticalScrollbarOptions: { visible: false } });
    box.focusable = false;
    return box;
  };
  const frame = new BoxRenderable(renderer, { width: "100%", height: "100%", flexDirection: "row" });
  const sidebar = new BoxRenderable(renderer, { width: SIDEBAR_COLUMNS, flexShrink: 0, border: ["right"], borderColor: quiet, paddingLeft: 1 });
  const main = new BoxRenderable(renderer, { flexGrow: 1, minWidth: 0, flexDirection: "column" });
  const header = new BoxRenderable(renderer, { height: 1, flexShrink: 0, marginBottom: 1, paddingLeft: 1, paddingRight: 1, flexDirection: "row", justifyContent: "space-between" });
  const list = scrollBox();
  const log = scrollBox();
  log.stickyScroll = true;
  log.stickyStart = "bottom";
  const chat = new BoxRenderable(renderer, { flexGrow: 1, minHeight: 0, flexDirection: "column" });
  const footer = new BoxRenderable(renderer, { flexShrink: 0, marginTop: 1, paddingLeft: 1, paddingRight: 1 });
  const bottomNav = new BoxRenderable(renderer, { height: 1, flexShrink: 0, flexDirection: "row", gap: 3, paddingLeft: 1 });
  [header, list, log, chat, footer, bottomNav].forEach((part) => main.add(part));
  [sidebar, main].forEach((part) => frame.add(part));
  renderer.root.add(frame);

  const clear = (box: BoxRenderable | ScrollBoxRenderable) => box.getChildren().forEach((child) => child.destroyRecursively());
  const navLine = (section: Section, isCurrent: boolean) => {
    const number = { text: `${SECTIONS.indexOf(section) + 1} `, isDim: true };
    const line = lineOf([number, { text: SECTION_TITLES[section], isBold: isCurrent, isDim: !isCurrent }]);
    line.onMouseDown = () => onSection(section);
    return line;
  };

  const rowBox = (row: Row, isChosen: boolean) => {
    const box = new BoxRenderable(renderer, { id: rowId(row), flexShrink: 0, marginBottom: row.lines.length > 1 ? 1 : 0 });
    row.lines.forEach((parts, index) => box.add(lineOf([{ text: isChosen && index === 0 ? "› " : "  " }, ...parts])));
    box.onMouseDown = () => onRow(row);
    return box;
  };
  // A row with details already has space after it.
  const hasSpaceAfter = (item: Item | undefined) => item === undefined || (item.kind === "row" && item.lines.length > 1);
  const itemBox = (item: Item, before: Item | undefined, chosenId: string | null) => {
    if (item.kind === "row") return rowBox(item, rowId(item) === chosenId);
    const box = new BoxRenderable(renderer, { flexShrink: 0, paddingLeft: 1, marginTop: item.kind === "heading" && !hasSpaceAfter(before) ? 1 : 0, marginBottom: item.kind === "heading" ? 1 : 0 });
    box.add(item.kind === "heading" ? lineOf(item.parts) : textOf(item.parts));
    return box;
  };

  let drawnList: Pick<AppShown, "items" | "chosenId"> | null = null;
  const drawList = ({ items, chosenId }: AppShown) => {
    if (Bun.deepEquals(drawnList, { items, chosenId })) return;
    const hasMoved = drawnList?.chosenId !== chosenId;
    drawnList = { items, chosenId };
    clear(list);
    items.forEach((item, index) => list.add(itemBox(item, items[index - 1], chosenId)));
    const isFirstRow = chosenId !== null && items.find((item) => item.kind === "row" && rowId(item) === chosenId) === items.find(({ kind }) => kind === "row");
    // The first row's heading comes into view with it.
    if (hasMoved && isFirstRow) list.scrollTo(0);
    else if (hasMoved && chosenId !== null) list.scrollChildIntoView(chosenId);
  };

  return {
    chat,
    show: (shown: AppShown) => {
      const isWide = renderer.width >= WIDE_COLUMNS;
      sidebar.visible = isWide;
      // As on a phone, an open session has the whole screen.
      bottomNav.visible = !isWide && shown.view !== "chat";
      clear(sidebar);
      clear(bottomNav);
      if (isWide) {
        [lineOf([{ text: `${LOGO} ` }, { text: "Talos", isBold: true }]), lineOf([]), ...SECTIONS.map((section) => navLine(section, section === shown.section))].forEach((line) => sidebar.add(line));
      } else {
        SECTIONS.forEach((section) => bottomNav.add(navLine(section, section === shown.section)));
      }
      clear(header);
      header.add(lineOf([{ text: shown.title, isBold: true }]));
      header.add(lineOf([{ text: `${shown.machineName}  `, isDim: true }, ...shown.connection]));
      list.visible = shown.view === "list";
      log.visible = shown.view === "log";
      chat.visible = shown.view === "chat";
      if (shown.view === "list") drawList(shown);
      clear(footer);
      if (shown.notice) footer.add(textOf([{ text: shown.notice.text, ...(shown.notice.isProblem && { color: "red" as const }) }]));
      // Wraps when it has to: a key that isn't shown can't be found.
      footer.add(textOf([{ text: shown.hints, isDim: true }]));
    },
    addLogLines: (lines: readonly string[]) => {
      lines.forEach((line) => log.add(textOf([{ text: line }])));
      log.getChildren().slice(0, -MAX_LOG_LINES).forEach((child) => child.destroyRecursively());
    },
    clearLog: () => clear(log),
    scrollLog: (screens: number) => log.scrollBy(screens, "viewport"),
  };
};
