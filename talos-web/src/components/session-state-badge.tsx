import { BotIcon, KanbanIcon, UnplugIcon, type LucideIcon } from "lucide-react";
import type { LinkState, SessionState } from "talos-shared";
import { Block, type BlockFill } from "@/components/blocks";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

const STATE_LOOKS: Record<SessionState, { label: string; mark: BlockFill; color: string }> = {
  starting: { label: "Starting", mark: "none", color: "text-muted-foreground" },
  idle: { label: "Ready", mark: "done", color: "text-success" },
  working: { label: "Working", mark: "doing", color: "text-info" },
  "needs-you": { label: "Needs you", mark: "done", color: "text-warning" },
};

// An icon that says one thing about the session, its words on hover.
const SessionMark = ({ icon: Icon, label }: { icon: LucideIcon; label: string }) => (
  <Tooltip>
    <TooltipTrigger asChild>
      <span role="img" aria-label={label} className="text-muted-foreground">
        <Icon className="size-3.5" />
      </span>
    </TooltipTrigger>
    <TooltipContent>{label}</TooltipContent>
  </Tooltip>
);

// While its machine is offline, the state it last had isn't known to hold.
const OFFLINE_LOOK: (typeof STATE_LOOKS)[SessionState] = { label: "Offline", mark: "none", color: "text-muted-foreground" };

type SessionMarksProps = { link?: LinkState; isSelfStarted?: true; manager?: string };

export const SessionMarks = ({ link, isSelfStarted, manager }: SessionMarksProps) => (
  <>
    {manager && <SessionMark icon={KanbanIcon} label={`Manager ${manager}`} />}
    {isSelfStarted && <SessionMark icon={BotIcon} label="Started by Claude Code" />}
    {link === "lost" && <SessionMark icon={UnplugIcon} label="Link lost" />}
  </>
);

type SessionStateBadgeProps = SessionMarksProps & { state: SessionState; isMachineConnected: boolean };

export const SessionStateBadge = ({ state, isMachineConnected, link, isSelfStarted, manager }: SessionStateBadgeProps) => {
  const look = isMachineConnected ? STATE_LOOKS[state] : OFFLINE_LOOK;
  return (
    <span className="inline-flex shrink-0 items-center gap-(--slag-space-3) text-sm">
      <Block fill={look.mark} className={look.color} />
      <span className="tag">{look.label}</span>
      <SessionMarks link={link} isSelfStarted={isSelfStarted} manager={manager} />
    </span>
  );
};
