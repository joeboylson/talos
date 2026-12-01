import type { ReactNode } from "react";
import { Block } from "@/components/blocks";
import { PageLink } from "@/components/page-link";
import { isSelectingIn } from "@/row-click";

type SectionProps = { title: string; count?: number; mark?: ReactNode; children: ReactNode };

// One group on a page: what it is, then its rows, with lines between them.
// Every row has its own top line, so they're all the same height: one a pixel
// taller would put its marks between pixels.
export const Section = ({ title, count, mark, children }: SectionProps) => (
  <section aria-label={title} className="flex flex-col gap-(--slag-space-3)">
    <h2 className="tag flex items-center gap-(--slag-space-3) text-muted-foreground">
      {mark}
      {title}
      {count !== undefined && <span className="tabular-nums">{count}</span>}
    </h2>
    <ul className="border-b *:border-t" aria-label={title}>
      {children}
    </ul>
  </section>
);

type RowProps = {
  name: string;
  href: string;
  onOpen: () => void;
  // Beside the name, after the name, and under it.
  icon?: ReactNode;
  marks?: ReactNode;
  children?: ReactNode;
  // At its end: what it's like now, then its menu.
  aside?: ReactNode;
  menu?: ReactNode;
};

// Anywhere on a row opens it, except its menu. Its name is the real link.
export const Row = ({ name, href, onOpen, icon, marks, children, aside, menu }: RowProps) => (
  <li className="flex min-h-(--slag-space-7) cursor-pointer items-center gap-(--slag-space-4) py-(--slag-space-3) hover:bg-muted" onClick={(event) => !isSelectingIn(event) && onOpen()}>
    {icon}
    <div className="flex min-w-0 flex-1 flex-col gap-(--slag-space-1)">
      <div className="flex min-w-0 items-center gap-(--slag-space-3)">
        <PageLink href={href} onOpen={onOpen} className="min-w-0 truncate font-medium">
          <bdi>{name}</bdi>
        </PageLink>
        {marks}
      </div>
      {children}
    </div>
    {aside && <div className="flex shrink-0 items-center gap-(--slag-space-3) text-sm text-muted-foreground">{aside}</div>}
    {menu && <div onClick={(event) => event.stopPropagation()}>{menu}</div>}
  </li>
);

// A page's width and space around it, with its actions on top.
export const PageBody = ({ actions, children }: { actions?: ReactNode; children: ReactNode }) => (
  <div className="flex centered-page flex-col gap-(--slag-space-6) px-(--slag-space-5) pb-(--slag-space-6)">
    {actions && <div className="flex min-h-11 flex-wrap items-center justify-end gap-(--slag-space-3)">{actions}</div>}
    {children}
  </div>
);

// Nothing here yet: every mark is the one for not started.
export const EmptyPage = ({ children }: { children: ReactNode }) => (
  <div className="flex flex-col items-center gap-(--slag-space-4) border-y py-(--slag-space-7) text-muted-foreground">
    <Block fill="none" className="[--dot:4px]" />
    <p>{children}</p>
  </div>
);
