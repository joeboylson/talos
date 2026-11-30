import { EllipsisIcon } from "lucide-react";
import { Fragment, useRef } from "react";
import { IconButton } from "@/components/icon-button";
import { ModeToggle } from "@/components/mode-toggle";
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
import { Separator } from "@/components/ui/separator";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

// Each step of where you are, matching the address: Machines › work-mac.
// Every step but the last goes back to that page.
export type Crumb = { label: string; onOpen?: () => void };

type SiteHeaderProps = { crumbs: Crumb[]; isLive: boolean };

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
            <button type="button" className="max-w-40 truncate" onClick={crumb.onOpen}>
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

export const SiteHeader = ({ crumbs, isLive }: SiteHeaderProps) => {
  const { first, inMenu, last } = splitCrumbs(crumbs, useIsMobile());
  return (
    <header className="flex h-(--header-height) shrink-0 items-center gap-2 border-b transition-[width,height] ease-linear group-has-data-[collapsible=icon]/sidebar-wrapper:h-(--header-height)">
      <div className="flex w-full items-center gap-1 px-4 lg:gap-2 lg:px-6">
        <SidebarTrigger className="-ml-1" />
        <Separator orientation="vertical" className="mx-2 data-[orientation=vertical]:h-4" />
        <Breadcrumb className="min-w-0">
          <BreadcrumbList className="flex-nowrap text-base">
            <CrumbSteps crumbs={first} />
            {first.length > 0 && <BreadcrumbSeparator />}
            {inMenu.length > 0 && <CrumbMenu crumbs={inMenu} />}
            {inMenu.length > 0 && <BreadcrumbSeparator />}
            <CrumbSteps crumbs={last} />
          </BreadcrumbList>
        </Breadcrumb>
        <div className="ml-auto flex items-center gap-2">
          <Tooltip>
            <TooltipTrigger asChild>
              <span
                role="status"
                aria-label={isLive ? "Live" : "Reconnecting"}
                className={isLive ? "size-2 rounded-full bg-green-500" : "size-2 animate-pulse rounded-full bg-muted-foreground"}
              />
            </TooltipTrigger>
            <TooltipContent>{isLive ? "Live" : "Reconnecting"}</TooltipContent>
          </Tooltip>
          <ModeToggle />
        </div>
      </div>
    </header>
  );
};
