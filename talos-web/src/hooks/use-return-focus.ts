import { useRef } from "react";

// For a dialog with no button of its own (a menu opened it, say), which would
// otherwise lose the focus when it closes: it goes back to what had it.
export const useReturnFocus = () => {
  const before = useRef<Element | null>(null);
  return {
    onOpenAutoFocus: () => {
      before.current = document.activeElement;
    },
    onCloseAutoFocus: (event: Event) => {
      if (!(before.current instanceof HTMLElement) || !before.current.isConnected) return;
      event.preventDefault();
      before.current.focus();
    },
  };
};
