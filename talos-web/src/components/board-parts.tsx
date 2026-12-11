import { BellIcon, BotIcon, HourglassIcon, KanbanIcon, ListTreeIcon, MessageCircleQuestionIcon, ServerIcon, SquareTerminalIcon, UserRoundIcon, type LucideIcon } from "lucide-react";
import type { BoardHow, BoardTaskView } from "talos-shared";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { readClaim, showWaits, type WaitKind } from "@/board-waits";

// An icon that says one thing, its words on hover and to screen readers.
export const IconMark = ({ icon: Icon, label, className = "text-muted-foreground" }: { icon: LucideIcon; label: string; className?: string }) => (
  <Tooltip>
    <TooltipTrigger asChild>
      <span role="img" aria-label={label} className={`inline-flex shrink-0 ${className}`}>
        <Icon className="size-3.5" />
      </span>
    </TooltipTrigger>
    <TooltipContent>{label}</TooltipContent>
  </Tooltip>
);

const HOW_ICONS: Partial<Record<BoardHow, { icon: LucideIcon; label: string }>> = {
  "worker-read": { icon: BotIcon, label: "Worker" },
  "worker-edit": { icon: BotIcon, label: "Worker" },
  run: { icon: SquareTerminalIcon, label: "Command" },
  wait: { icon: BellIcon, label: "Wait" },
};

export const HowMark = ({ how }: { how: BoardHow }) => {
  const shown = HOW_ICONS[how];
  return shown ? <IconMark icon={shown.icon} label={shown.label} /> : null;
};

const WAIT_LOOKS: Record<WaitKind, { icon: LucideIcon; label: (label: string) => string }> = {
  signal: { icon: BellIcon, label: (signal) => `Waits for ${signal}` },
  "sub-tasks": { icon: ListTreeIcon, label: (count) => `Waits for ${count} sub-tasks` },
  person: { icon: UserRoundIcon, label: (owner) => `Waits for ${owner} to tick` },
  question: { icon: MessageCircleQuestionIcon, label: (id) => `Waits for an answer to ${id}` },
  task: { icon: HourglassIcon, label: (id) => `Waits for ${id}` },
  other: { icon: HourglassIcon, label: (text) => text },
};

// Who has it, and what it waits for: an icon and a word each.
export const TaskFacts = ({ task, subTaskCount }: { task: BoardTaskView; subTaskCount: number }) => {
  const claim = task.claimedBy === undefined ? null : readClaim(task.claimedBy);
  // Open sub-tasks go with the count of them all: 1/2 open.
  const allWaits = showWaits(task.waitingFor);
  const openSubTasks = allWaits.find(({ kind }) => kind === "sub-tasks")?.label;
  const waits = allWaits.filter(({ kind }) => kind !== "sub-tasks");
  if (!claim && waits.length === 0 && subTaskCount === 0) return null;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-(--slag-space-4) gap-y-(--slag-space-1) text-sm text-muted-foreground">
      {subTaskCount > 0 && (
        <span className="inline-flex items-center gap-(--slag-space-2)">
          <IconMark icon={ListTreeIcon} label={openSubTasks ? `Waits for ${openSubTasks} of ${subTaskCount} sub-tasks` : "Sub-tasks"} />
          <span className="tabular-nums">{openSubTasks ? `${openSubTasks}/${subTaskCount} open` : subTaskCount}</span>
        </span>
      )}
      {claim && (
        <span className="inline-flex min-w-0 items-center gap-(--slag-space-2)">
          <IconMark icon={claim.isManager ? KanbanIcon : ServerIcon} label={claim.isManager ? `Manager ${claim.name} has it` : `${claim.name} has it`} className="text-info" />
          <bdi className="truncate">{claim.name}</bdi>
        </span>
      )}
      {waits.map(({ kind, label }) => {
        const look = WAIT_LOOKS[kind];
        return (
          <span key={`${kind}:${label}`} className="inline-flex min-w-0 items-center gap-(--slag-space-2)">
            <IconMark icon={look.icon} label={look.label(label)} />
            <bdi className="truncate">{label}</bdi>
          </span>
        );
      })}
    </div>
  );
};

// Held, and why when tapped: the reason can be long.
export const HeldTag = ({ reason }: { reason: string }) => (
  <Popover>
    <PopoverTrigger asChild>
      <Button variant="ghost" className="tag h-11 px-(--slag-space-3) text-warning md:h-8" onClick={(event) => event.stopPropagation()}>
        Held
      </Button>
    </PopoverTrigger>
    <PopoverContent className="max-w-80 text-sm break-words" onClick={(event) => event.stopPropagation()}>
      {reason}
    </PopoverContent>
  </Popover>
);
