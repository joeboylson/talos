import { MessageSquareIcon, RefreshCwIcon, RepeatIcon, SquareIcon } from "lucide-react";
import { contextPercent, isContextHigh, isProgressOld, overallProgress, type MachineSummary } from "talos-shared";
import { IconButton } from "@/components/icon-button";
import { ProgressMeter } from "@/components/progress-report";
import { SessionStateBadge } from "@/components/session-state-badge";
import { SessionStatusBadge } from "@/components/session-status-badge";
import { PageLink } from "@/components/page-link";
import { StartSessionDialog, type StartControls } from "@/components/start-session-dialog";
import { StartTroubles } from "@/components/start-troubles";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { buildLocationPath, folderLocation } from "@/hooks/use-page-path";
import { unseenTrouble } from "@/session-starts";
import { buildSessionRows, type SessionRow } from "@/session-rows";

// machines: null until the first list arrives, so "No sessions" never flashes.
type SessionsTableProps = StartControls & {
  machines: MachineSummary[] | null;
  notice: string | null;
  onOpen: (sessionRow: SessionRow) => void;
  onStop: (sessionRow: SessionRow) => void;
  onAskUpdate: (sessionRow: SessionRow) => void;
};

// Where it started, as short as it can be: from its folder down, linked to
// that place. Just the path if no folder holds it any more.
const SessionFolder = ({ sessionRow: { folderAddress, path }, onOpenPage }: { sessionRow: SessionRow } & Pick<StartControls, "onOpenPage">) => {
  if (!folderAddress) return <bdi title={path}>{path}</bdi>;
  const location = folderLocation(folderAddress);
  return (
    <PageLink href={buildLocationPath(location)} onOpen={() => onOpenPage(location)} title={path} className="hover:underline">
      <bdi>{[folderAddress.folderName, ...folderAddress.subfolderPath].join(" / ")}</bdi>
    </PageLink>
  );
};

export const SessionsTable = ({ machines, notice, onOpen, onStop, onAskUpdate, ...startControls }: SessionsTableProps) => {
  const sessionRows = buildSessionRows(machines ?? []);

  return (
    <div className="flex flex-col gap-4 px-4 lg:px-6">
      <StartTroubles starts={unseenTrouble(startControls.starts)} onDismiss={startControls.onForget} />
      <div className="flex items-center justify-end gap-2">
        {notice && <p className="mr-auto text-sm text-destructive">{notice}</p>}
        <StartSessionDialog machines={machines ?? []} {...startControls} />
      </div>
      <div className="overflow-hidden rounded-lg border">
        <Table>
          <TableHeader className="bg-muted">
            <TableRow>
              <TableHead>Session</TableHead>
              <TableHead>Machine</TableHead>
              <TableHead>Folder</TableHead>
              <TableHead>State</TableHead>
              <TableHead>Context</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="w-0" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {machines !== null && sessionRows.length === 0 && (
              <TableRow>
                <TableCell colSpan={7} className="h-24 text-center text-muted-foreground">
                  No sessions
                </TableCell>
              </TableRow>
            )}
            {sessionRows.map((sessionRow) => (
              <TableRow key={`${sessionRow.machineId}:${sessionRow.sessionName}`}>
                <TableCell className="font-medium">
                  <button type="button" className="hover:underline" onClick={() => onOpen(sessionRow)}>
                    {sessionRow.sessionName}
                  </button>
                  {sessionRow.loop && !sessionRow.loop.hasEnded && (
                    <RepeatIcon role="img" aria-label="Loop running" className="ml-1.5 inline size-3.5 text-muted-foreground" />
                  )}
                  {sessionRow.progress && (
                    <ProgressMeter
                      bar={overallProgress(sessionRow.progress.bars)}
                      label={`${sessionRow.sessionName} progress`}
                      className={`mt-1.5 w-24 ${isProgressOld(sessionRow.progress, sessionRow.loop, sessionRow.state) ? "opacity-50" : ""}`}
                    />
                  )}
                </TableCell>
                <TableCell>{sessionRow.machineName}</TableCell>
                <TableCell className="max-w-48 truncate">
                  <SessionFolder sessionRow={sessionRow} onOpenPage={startControls.onOpenPage} />
                </TableCell>
                <TableCell>
                  <SessionStateBadge
                    state={sessionRow.state}
                    isMachineConnected={sessionRow.isMachineConnected}
                    link={sessionRow.link}
                    isSelfStarted={sessionRow.isSelfStarted}
                  />
                </TableCell>
                <TableCell className="text-muted-foreground tabular-nums">
                  {sessionRow.context && (
                    <span className="inline-flex items-center gap-1.5">
                      {contextPercent(sessionRow.context)}%
                      {isContextHigh(sessionRow.context, sessionRow.handoffSettings) && (
                        <span role="img" aria-label="Getting full" className="size-2 rounded-full bg-amber-500" />
                      )}
                    </span>
                  )}
                </TableCell>
                <TableCell className="max-w-xs">
                  {sessionRow.status && <SessionStatusBadge status={sessionRow.status} />}
                </TableCell>
                <TableCell>
                  <div className="flex justify-end gap-1">
                    <IconButton
                      label={`Ask ${sessionRow.sessionName} for an update`}
                      icon={<RefreshCwIcon />}
                      disabled={!sessionRow.isMachineConnected}
                      onClick={() => onAskUpdate(sessionRow)}
                    />
                    <IconButton
                      label={`Open ${sessionRow.sessionName}`}
                      icon={<MessageSquareIcon />}
                      onClick={() => onOpen(sessionRow)}
                    />
                    <IconButton
                      label={`Stop ${sessionRow.sessionName}`}
                      icon={<SquareIcon />}
                      disabled={!sessionRow.isMachineConnected}
                      onClick={() => onStop(sessionRow)}
                    />
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
};
