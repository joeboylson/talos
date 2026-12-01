import type { CurrentUserResponse } from "talos-shared";
import { PageLink } from "@/components/page-link";
import { VIEWS, type View } from "@/constants";
import { buildLocationPath } from "@/hooks/use-page-path";
import { buildNavItems, viewLocation } from "@/nav-items";

type BottomNavProps = { currentUser: CurrentUserResponse; activeView: View; onViewChange: (view: View) => void };

// A phone's way around: every main page in view, by the thumb. Wider screens
// have the sidebar instead.
export const BottomNav = ({ currentUser, activeView, onViewChange }: BottomNavProps) => (
  <nav aria-label="Main" className="sticky bottom-0 z-20 flex border-t bg-background pb-[env(safe-area-inset-bottom)] md:hidden">
    {buildNavItems(currentUser.isAdmin).map(({ view, icon: Icon }) => {
      const isActive = view === activeView;
      return (
        <PageLink
          key={view}
          href={buildLocationPath(viewLocation(view))}
          onOpen={() => onViewChange(view)}
          aria-current={isActive ? "page" : undefined}
          className={`flex min-h-(--slag-space-7) flex-1 flex-col items-center justify-center gap-(--slag-space-1) border-t-2 text-sm ${isActive ? "border-brand font-medium" : "border-transparent text-muted-foreground"}`}
        >
          <Icon className="size-5" aria-hidden />
          {VIEWS[view].title}
        </PageLink>
      );
    })}
  </nav>
);
