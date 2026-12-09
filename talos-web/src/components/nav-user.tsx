import { EllipsisVerticalIcon, LogOutIcon } from "lucide-react";
import type { ReactNode } from "react";
import type { CurrentUserResponse } from "talos-shared";
import { useTheme } from "@/components/theme-provider";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import { buildInitials } from "@/describe";
import { useProgressShown } from "@/progress-shown";
import { THEME_CHOICES, THEME_LABELS, type ThemeChoice } from "@/theme";

type AccountProps = { currentUser: CurrentUserResponse; onSignOut: () => void };

const Initials = ({ currentUser }: Pick<AccountProps, "currentUser">) => (
  <Avatar className="size-8">
    <AvatarFallback className="text-sm">{buildInitials(currentUser.displayName)}</AvatarFallback>
  </Avatar>
);

const AccountMenu = ({ currentUser, onSignOut, side, children }: AccountProps & { side: "top" | "bottom"; children: ReactNode }) => {
  const { themeChoice, setThemeChoice } = useTheme();
  const { shown, setIsShown } = useProgressShown();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent className="min-w-56" side={side} align="end">
        <DropdownMenuLabel className="flex flex-col font-normal">
          <span className="truncate font-medium">{currentUser.displayName}</span>
          <span className="text-muted-foreground">{currentUser.isAdmin ? "Admin" : "Member"}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuRadioGroup aria-label="Theme" value={themeChoice} onValueChange={(choice) => setThemeChoice(choice as ThemeChoice)}>
          {THEME_CHOICES.map((choice) => (
            <DropdownMenuRadioItem key={choice} value={choice} className="min-h-11 md:min-h-8">
              {THEME_LABELS[choice]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuCheckboxItem className="min-h-11 md:min-h-8" checked={shown.isShown} onCheckedChange={(checked) => setIsShown(checked === true)}>
          Progress bars
        </DropdownMenuCheckboxItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem className="min-h-11 md:min-h-8" onClick={onSignOut}>
          <LogOutIcon />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

// In a phone's header, which has no sidebar.
export const HeaderAccount = (props: AccountProps) => (
  <AccountMenu {...props} side="bottom">
    <Button variant="ghost" size="icon" className="-mr-(--slag-space-2) size-11 rounded-full md:hidden" aria-label="Account">
      <Initials currentUser={props.currentUser} />
    </Button>
  </AccountMenu>
);

export const NavUser = (props: AccountProps) => (
  <SidebarMenu>
    <SidebarMenuItem>
      <AccountMenu {...props} side="top">
        <SidebarMenuButton size="lg">
          <Initials currentUser={props.currentUser} />
          <span className="truncate font-medium">{props.currentUser.displayName}</span>
          <EllipsisVerticalIcon className="ml-auto size-4" />
        </SidebarMenuButton>
      </AccountMenu>
    </SidebarMenuItem>
  </SidebarMenu>
);
