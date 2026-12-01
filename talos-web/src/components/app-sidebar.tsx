import type { ComponentProps } from "react";
import type { CurrentUserResponse } from "talos-shared";
import { Logo } from "@/components/blocks";
import { NavUser } from "@/components/nav-user";
import { PageLink } from "@/components/page-link";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { VIEWS, type View } from "@/constants";
import { buildLocationPath } from "@/hooks/use-page-path";
import { buildNavItems, viewLocation } from "@/nav-items";

type AppSidebarProps = ComponentProps<typeof Sidebar> & {
  currentUser: CurrentUserResponse;
  activeView: View;
  onViewChange: (view: View) => void;
  onSignOut: () => void;
};

// Only on wider screens: a phone has the bottom bar (see bottom-nav.tsx).
export const AppSidebar = ({ currentUser, activeView, onViewChange, onSignOut, ...sidebarProps }: AppSidebarProps) => (
  <Sidebar collapsible="offcanvas" {...sidebarProps}>
    <SidebarHeader className="h-(--header-height) justify-center pb-[9px] px-(--slag-space-5)">
      <span className="flex h-6 items-center gap-(--slag-space-4) text-xl font-medium">
        <Logo />
        Talos
      </span>
    </SidebarHeader>
    <SidebarContent>
      <SidebarGroup className="px-(--slag-space-4)">
        <SidebarGroupContent>
          <SidebarMenu>
            {buildNavItems(currentUser.isAdmin).map(({ view, icon: Icon }) => (
              <SidebarMenuItem key={view}>
                <SidebarMenuButton asChild className="h-(--slag-space-6)" isActive={activeView === view}>
                  <PageLink href={buildLocationPath(viewLocation(view))} onOpen={() => onViewChange(view)} aria-current={activeView === view ? "page" : undefined}>
                    <Icon className={activeView === view ? "text-brand" : ""} />
                    <span>{VIEWS[view].title}</span>
                  </PageLink>
                </SidebarMenuButton>
              </SidebarMenuItem>
            ))}
          </SidebarMenu>
        </SidebarGroupContent>
      </SidebarGroup>
    </SidebarContent>
    <SidebarFooter className="px-(--slag-space-4)">
      <NavUser currentUser={currentUser} onSignOut={onSignOut} />
    </SidebarFooter>
  </Sidebar>
);
