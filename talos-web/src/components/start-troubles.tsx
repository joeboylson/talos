import { XIcon } from "lucide-react";
import { IconButton } from "@/components/icon-button";
import { PageLink } from "@/components/page-link";
import { buildLocationPath, SESSIONS_PAGE, type PageLocation } from "@/hooks/use-page-path";
import { describeStart, type SessionStart } from "@/session-starts";

// onOpenPage: missing on Sessions itself, which needs no link to it.
type StartTroublesProps = { starts: SessionStart[]; onOpenPage?: (location: PageLocation) => void; onDismiss: (requestId: string) => void };

// Starts that went wrong, or may have worked, after their dialog closed.
export const StartTroubles = ({ starts, onOpenPage, onDismiss }: StartTroublesProps) =>
  starts.map((start) => (
    <div key={start.requestId} role="alert" className="flex items-center gap-2 text-sm text-destructive">
      {/* Only the name is shortened, never what went wrong. */}
      <bdi className="min-w-0 truncate">{start.target.place.subfolderPath.at(-1) ?? start.target.place.folderName}</bdi>
      <span className="shrink-0">{describeStart(start)}</span>
      {onOpenPage && start.phase === "unknown" && (
        <PageLink href={buildLocationPath(SESSIONS_PAGE)} onOpen={() => onOpenPage(SESSIONS_PAGE)} className="underline">
          Sessions
        </PageLink>
      )}
      <IconButton label="Dismiss" icon={<XIcon />} className="size-11 md:size-8" onClick={() => onDismiss(start.requestId)} />
    </div>
  ));
