import { EllipsisIcon } from "lucide-react";
import { Fragment, useRef, type ReactNode } from "react";
import type { CurrentUserResponse } from "talos-shared";
import { Block, Loading } from "@/components/blocks";
import { IconButton } from "@/components/icon-button";
import { HeaderAccount } from "@/components/nav-user";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useIsMobile } from "@/hooks/use-mobile";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

// Each step of where you are, matching the address: Machines › work-mac.
// Every step but the last goes back to that page.
export type Crumb = { label: string; onOpen?: () => void };

// quickSwitch: the button that switches between recent sessions.
type SiteHeaderProps = { crumbs: Crumb[]; isLive: boolean; currentUser: CurrentUserResponse; onSignOut: () => void; quickSwitch?: ReactNode };

// The header is one line, so a deep place keeps its first and last steps, and
// the rest go in a menu. A phone keeps only the last.
const DESKTOP_LAST_CRUMBS = 2;
export const splitCrumbs = (crumbs: readonly Crumb[], isMobile: boolean): { first: Crumb[]; inMenu: Crumb[]; last: Crumb[] } => {
  if (isMobile) return crumbs.length <= 2 ? { first: [], inMenu: [], last: [...crumbs] } : { first: [], inMenu: crumbs.slice(0, -1), last: crumbs.slice(-1) };
  if (crumbs.length <= DESKTOP_LAST_CRUMBS + 2) return { first: [], inMenu: [], last: [...crumbs] };
  return { first: crumbs.slice(0, 1), inMenu: crumbs.slice(1, -DESKTOP_LAST_CRUMBS), last: crumbs.slice(-DESKTOP_LAST_CRUMBS) };
};

const CrumbSteps = ({ crumbs }: { crumbs: Crumb[] }) =>
  crumbs.map((crumb, crumbIndex) => (
    // Two steps can have one name (src/src), so it can't be the key.
    <Fragment key={crumbIndex}>
      {crumbIndex > 0 && <BreadcrumbSeparator />}
      <BreadcrumbItem className="min-w-0">
        {crumb.onOpen ? (
          <BreadcrumbLink asChild>
            <button type="button" className="min-h-11 max-w-40 truncate md:min-h-8" onClick={crumb.onOpen}>
              <bdi>{crumb.label}</bdi>
            </button>
          </BreadcrumbLink>
        ) : (
          <BreadcrumbPage className="truncate font-medium">
            <bdi>{crumb.label}</bdi>
          </BreadcrumbPage>
        )}
      </BreadcrumbItem>
    </Fragment>
  ));

// A chosen step opens once the menu has closed: until then the menu holds the
// focus, and then gives it back to its button, so the page couldn't take it.
const CrumbMenu = ({ crumbs }: { crumbs: Crumb[] }) => {
  const chosen = useRef<Crumb | null>(null);
  const openChosen = (event: Event) => {
    if (!chosen.current) return;
    event.preventDefault();
    chosen.current.onOpen?.();
    chosen.current = null;
  };
  return (
    <BreadcrumbItem>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton label="Folders above" icon={<EllipsisIcon />} className="size-11 md:size-8" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="max-w-72" onCloseAutoFocus={openChosen}>
          {crumbs.map((crumb, crumbIndex) => (
            <DropdownMenuItem key={crumbIndex} className="min-h-11 md:min-h-8" onSelect={() => void (chosen.current = crumb)}>
              <bdi className="truncate">{crumb.label}</bdi>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </BreadcrumbItem>
  );
};

export const SiteHeader = ({ crumbs, isLive, currentUser, onSignOut, quickSwitch }: SiteHeaderProps) => {
  const { first, inMenu, last } = splitCrumbs(crumbs, useIsMobile());
  return (
    <header className="flex h-(--header-height) shrink-0 items-center border-b">
      <div className="flex w-full items-center gap-(--slag-space-3) px-(--slag-space-5)">
        <SidebarTrigger className="-ml-(--slag-space-2) hidden size-8 md:inline-flex" />
        <Breadcrumb className="min-w-0">
          <BreadcrumbList className="flex-nowrap text-base text-muted-foreground">
            <CrumbSteps crumbs={first} />
            {first.length > 0 && <BreadcrumbSeparator />}
            {inMenu.length > 0 && <CrumbMenu crumbs={inMenu} />}
            {inMenu.length > 0 && <BreadcrumbSeparator />}
            <CrumbSteps crumbs={last} />
          </BreadcrumbList>
        </Breadcrumb>
        <div className="ml-auto flex shrink-0 items-center gap-2 pl-2">
          {quickSwitch}
          <Tooltip>
            <TooltipTrigger asChild>
              <span role="status" aria-label={isLive ? "Live" : "Reconnecting"} className="inline-flex">
                <span className="sr-only">{isLive ? "Live" : "Reconnecting"}</span>
                {isLive ? <Block fill="done" className="text-success" /> : <Loading />}
              </span>
            </TooltipTrigger>
            <TooltipContent>{isLive ? "Live" : "Reconnecting"}</TooltipContent>
          </Tooltip>
          <HeaderAccount currentUser={currentUser} onSignOut={onSignOut} />
        </div>
      </div>
    </header>
  );
};
