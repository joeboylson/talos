import type { MouseEvent } from "react";

// Dragging across a row's text to copy it ends in a click too.
export const isSelectingIn = ({ currentTarget }: MouseEvent): boolean => {
  const selection = getSelection();
  return selection !== null && !selection.isCollapsed && selection.containsNode(currentTarget as Element, true);
};
