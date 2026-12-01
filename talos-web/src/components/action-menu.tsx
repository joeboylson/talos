import { cn } from "cn";
import { EllipsisIcon, type LucideIcon } from "lucide-react";
import { useRef } from "react";
import { IconButton } from "@/components/icon-button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

export type MenuAction = { label: string; icon: LucideIcon; onChoose: () => void; isDisabled?: boolean; isDestructive?: boolean };

// What's used less often, each with its name. An action runs as the menu gives
// the focus back to its button: a dialog can then take it, and returns it there.
// heading: what the actions are for, when the page doesn't show it.
export const ActionMenu = ({ label, heading, actions, className }: { label: string; heading?: string; className?: string; actions: readonly MenuAction[] }) => {
  const chosen = useRef<MenuAction | null>(null);
  const runChosen = () => {
    chosen.current?.onChoose();
    chosen.current = null;
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton label={label} icon={<EllipsisIcon />} className={cn("size-11 md:size-8", className)} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-w-72" onCloseAutoFocus={runChosen}>
        {heading && (
          <DropdownMenuLabel className="font-mono text-xs font-normal break-all text-muted-foreground">
            <bdi>{heading}</bdi>
          </DropdownMenuLabel>
        )}
        {actions.map((action) => (
          <DropdownMenuItem
            key={action.label}
            className="min-h-11 md:min-h-8"
            disabled={action.isDisabled}
            variant={action.isDestructive ? "destructive" : "default"}
            onSelect={() => void (chosen.current = action)}
          >
            <action.icon />
            {action.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
