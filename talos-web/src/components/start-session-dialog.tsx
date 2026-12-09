import { ArrowRightIcon, MessageSquareIcon, PlusIcon } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { LIMITS, type MachineSummary } from "talos-shared";
import { Loading } from "@/components/blocks";
import { IconButton } from "@/components/icon-button";
import { MAIN_BUTTON, TALL_SELECT } from "@/components/main-button";
import { PageLink } from "@/components/page-link";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { placeKey, type PlaceTarget } from "@/folder-lists";
import { buildFolderRows } from "@/folder-rows";
import { buildLocationPath, SESSIONS_PAGE, type PageLocation } from "@/hooks/use-page-path";
import { describeStart, unsettledStart, type SessionStarts } from "@/session-starts";

export type StartControls = {
  starts: SessionStarts;
  onStart: (target: PlaceTarget, name?: string) => string;
  onWatch: (requestId: string, isWatched: boolean) => void;
  onForget: (requestId: string) => void;
  onOpenPage: (location: PageLocation) => void;
};

type StartSessionDialogProps = StartControls & {
  machines: MachineSummary[];
  // The place to start in, shown as text. Without one, a folder is picked.
  target?: PlaceTarget;
  isDisabled?: boolean;
};

// The dialog stays open while the session starts, then has a button that goes
// to it; it never opens by itself. Closing it doesn't cancel the start, and
// opening it again in the same place shows how that start is going.
export const StartSessionDialog = ({ machines, target, isDisabled = false, starts, onStart, onWatch, onForget, onOpenPage }: StartSessionDialogProps) => {
  const folderRows = buildFolderRows(machines);
  const openButton = useRef<HTMLButtonElement>(null);
  const [isOpen, setIsOpen] = useState(false);
  // The place is fixed when the dialog opens, whatever happens to the page.
  const [openTarget, setOpenTarget] = useState<PlaceTarget | null>(null);
  const [typedName, setTypedName] = useState("");
  const [requestId, setRequestId] = useState<string | null>(null);
  const start = requestId ? starts[requestId] : undefined;
  const startedName = machines.find(({ machineId }) => machineId === start?.target.machineId)?.sessions?.find(({ sessionId }) => sessionId === start?.sessionId)?.name;

  const follow = (nextTarget: PlaceTarget | null) => {
    setOpenTarget(nextTarget);
    setRequestId((nextTarget && unsettledStart(starts, nextTarget)?.requestId) ?? null);
  };

  const changeOpen = (isNowOpen: boolean) => {
    setIsOpen(isNowOpen);
    if (isNowOpen) {
      setTypedName("");
      return follow(target ?? null);
    }
    // Closed once it's settled, there's nothing left to show.
    if (start && start.phase !== "starting" && start.phase !== "started") onForget(start.requestId);
  };

  // Also runs when the page moves on and takes the dialog with it.
  useEffect(() => {
    if (!isOpen || !requestId) return;
    onWatch(requestId, true);
    return () => onWatch(requestId, false);
  }, [isOpen, requestId, onWatch]);

  const isPending = start?.phase === "starting" || start?.phase === "started";
  // A picked folder can be renamed or removed while the dialog is open. A fixed
  // place stays as it was.
  const pickedRow = folderRows.find((row) => openTarget !== null && placeKey(row.target) === placeKey(openTarget));
  const startTarget = target ? openTarget : (pickedRow?.target ?? null);
  const canSubmit = startTarget !== null && (!start || start.phase === "failed");
  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmit || !startTarget) return;
    if (start) onForget(start.requestId);
    setRequestId(onStart(startTarget, typedName.trim() || undefined));
  };

  const openMachineName = machines.find(({ machineId }) => machineId === openTarget?.machineId)?.machineName;
  const sessionPage: PageLocation = { pageKind: "sessions", machineName: openMachineName ?? null, sessionId: start?.sessionId ?? null };
  const openFrom = (location: PageLocation) => {
    changeOpen(false);
    onOpenPage(location);
  };

  return (
    <>
      <Button
        ref={openButton}
        className={MAIN_BUTTON}
        disabled={isDisabled || (!target && !folderRows.some(({ isMachineConnected }) => isMachineConnected))}
        onClick={() => changeOpen(true)}
      >
        <PlusIcon />
        Start a session
      </Button>
      <Dialog open={isOpen} onOpenChange={changeOpen}>
        <DialogContent
          className="sm:max-w-sm"
          aria-describedby={undefined}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            // A button that was turned off meanwhile can't take the focus, so the page does.
            const button = openButton.current;
            (button?.disabled ? button.closest<HTMLElement>('[role="region"]') : button)?.focus();
          }}
        >
          <form onSubmit={handleSubmit} className="flex min-w-0 flex-col gap-4">
            <DialogHeader>
              <DialogTitle>Start a session</DialogTitle>
            </DialogHeader>
            {target && openTarget ? (
              <p className="text-sm break-all text-muted-foreground" data-testid="start-place">
                {[openMachineName, openTarget.place.folderName, ...openTarget.place.subfolderPath].map((part, index) => (
                  <span key={index}>
                    {index > 0 && " / "}
                    <bdi>{part}</bdi>
                  </span>
                ))}
              </p>
            ) : (
              <Select
                value={openTarget ? placeKey(openTarget) : ""}
                disabled={start !== undefined && start.phase !== "failed"}
                onValueChange={(key) => {
                  // Its error has been seen, so it doesn't show again on the page.
                  if (start?.phase === "failed") onForget(start.requestId);
                  follow(folderRows.find((row) => placeKey(row.target) === key)?.target ?? null);
                }}
              >
                <SelectTrigger className={`w-full ${TALL_SELECT}`} aria-label="Folder">
                  <SelectValue placeholder="Folder" />
                </SelectTrigger>
                <SelectContent>
                  {folderRows.map(({ machineName, folderName, target: rowTarget, isMachineConnected }) => (
                    <SelectItem key={placeKey(rowTarget)} value={placeKey(rowTarget)} disabled={!isMachineConnected}>
                      {folderName}
                      <span className="text-muted-foreground">{machineName}</span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            {start?.phase === "ready" ? (
              <Button type="button" autoFocus className="h-11 md:h-9" onClick={() => openFrom(sessionPage)}>
                <MessageSquareIcon aria-hidden />
                <span className="truncate">{startedName}</span>
              </Button>
            ) : start?.phase === "unknown" ? (
              <p role="alert" className="flex items-center gap-2 text-sm text-destructive">
                {describeStart(start)}
                {/* The picker is on Sessions already. */}
                {target && (
                  <PageLink href={buildLocationPath(SESSIONS_PAGE)} onOpen={() => openFrom(SESSIONS_PAGE)} className="underline">
                    Sessions
                  </PageLink>
                )}
              </p>
            ) : (
              <>
                <div className="flex gap-2">
                  <Input
                    value={typedName}
                    maxLength={LIMITS.maxNameTextLength}
                    onChange={(event) => setTypedName(event.target.value)}
                    placeholder="Name"
                    aria-label="Session name"
                    autoComplete="off"
                    className="h-11 md:h-9"
                    readOnly={isPending}
                  />
                  <IconButton
                    label={isPending ? "Starting" : "Start"}
                    icon={isPending ? <Loading /> : <ArrowRightIcon />}
                    variant="default"
                    type="submit"
                    className="size-11 aria-disabled:opacity-50 md:size-9"
                    // Not disabled while it starts, or it would lose the focus.
                    disabled={!canSubmit && !isPending}
                    aria-disabled={isPending}
                  />
                </div>
                {start?.phase === "failed" && (
                  <p role="alert" className="text-sm text-destructive">
                    {describeStart(start)}
                  </p>
                )}
              </>
            )}
            <p role="status" className="sr-only">
              {isPending ? "Starting" : start?.phase === "ready" ? "Started" : ""}
            </p>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
};
