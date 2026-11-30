import type { ComponentProps, MouseEvent } from "react";

type PageLinkProps = Omit<ComponentProps<"a">, "onClick" | "href"> & { href: string; onOpen: () => void };

// A real link, so it can be copied or opened in a new tab; an ordinary click
// changes the page without loading it again.
export const PageLink = ({ href, onOpen, ...linkProps }: PageLinkProps) => {
  const openHere = (event: MouseEvent) => {
    // A row around a link opens it too, and one click should open it once.
    event.stopPropagation();
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    // A double-click's second click lands on what the first one just opened.
    if (event.detail > 1) return;
    onOpen();
  };
  return <a href={href} onClick={openHere} {...linkProps} />;
};
