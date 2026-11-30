// What has the focus on a page unless the person picks something else, like a
// session's message box. Marked on the element, so the page can find it.
export const DEFAULT_FOCUS = { "data-default-focus": true };
const DEFAULT_FOCUS_SELECTOR = "[data-default-focus]";
const USES_ITS_CLICK = "a, button, input, textarea, select, label, summary, [role=button], [role=menuitem]";

// On a touch screen, focusing a box opens the keyboard over the page, so
// there it's only focused when it's tapped itself.
export const hasMouse = (): boolean => matchMedia("(pointer: fine)").matches;

export const findDefaultFocus = (area: HTMLElement | null): HTMLElement | null =>
  hasMouse() ? (area?.querySelector<HTMLElement>(DEFAULT_FOCUS_SELECTOR) ?? null) : null;

// A click that does nothing else focuses the default. One in a menu or dialog
// comes through here too, though it's elsewhere, and so does the end of
// selecting text, which focusing would undo.
export const focusDefaultOnClick = ({ currentTarget, target }: { currentTarget: HTMLElement; target: EventTarget }): void => {
  if (!(target instanceof Element) || !currentTarget.contains(target) || target.closest(USES_ITS_CLICK)) return;
  if (getSelection()?.isCollapsed === false) return;
  findDefaultFocus(currentTarget)?.focus({ preventScroll: true });
};
