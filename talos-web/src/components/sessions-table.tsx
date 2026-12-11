import { PencilIcon, RefreshCwIcon, RepeatIcon, SquareIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { contextPercent, isContextHigh, isProgressOld, overallProgress, toSessionName, type MachineSummary } from "talos-shared";
import { AccountTag } from "@/components/account-usage";
import { ActionMenu } from "@/components/action-menu";
import { Block, type BlockFill } from "@/components/blocks";
import { ProgressMeter } from "@/components/progress-report";
import { EmptyPage, PageBody, Row, Section } from "@/components/row-list";
import { SessionMarks } from "@/components/session-state-badge";
import { SessionStatusNote } from "@/components/session-status-badge";
import { StartSessionDialog, type StartControls } from "@/components/start-session-dialog";
import { StartTroubles } from "@/components/start-troubles";
import { RenameDialog } from "@/components/rename-dialog";
import { StopSessionDialog } from "@/components/stop-session-dialog";
import { buildLocationPath } from "@/hooks/use-page-path";
import { isProgressVisible, useProgressShown } from "@/progress-shown";
import { buildSessionRows, groupSessionRows, sessionKey, type SessionGroup, type SessionRow } from "@/session-rows";
import { unseenTrouble } from "@/session-starts";

// machines: null until the first list arrives, so "No sessions" never flashes.
type SessionsTableProps = StartControls & {
  machines: MachineSummary[] | null;
  notice: string | null;
  onOpen: (sessionRow: SessionRow) => void;
  onStop: (sessionRow: SessionRow) => void;
  // Returns false if the rename wasn't sent.
  onRename: (sessionRow: SessionRow, name: string) => boolean;
  onAskUpdate: (sessionRow: SessionRow) => void;
};

const GROUP_MARKS: Record<SessionGroup, { fill: BlockFill; color: string }> = {
  "Needs you": { fill: "done", color: "text-warning" },
  Working: { fill: "doing", color: "text-info" },
  Ready: { fill: "done", color: "text-success" },
  Offline: { fill: "none", color: "text-muted-foreground" },
};

// Where it started, as short as it can be: from its folder down, or just its
// path if no folder holds it any more.
const placeOf = ({ machineName, folderAddress, path }: SessionRow): string =>
  [machineName, ...(folderAddress ? [folderAddress.folderName, ...folderAddress.subfolderPath] : [path])].join(" / ");

const ContextUse = ({ sessionRow: { context, handoffSettings } }: { sessionRow: SessionRow }) => {
  if (!context) return null;
  const isHigh = isContextHigh(context, handoffSettings);
  return (
    // A phone shows it only once it matters.
    <span className={`tag items-center gap-(--slag-space-2) tabular-nums ${isHigh ? "inline-flex font-medium text-warning" : "hidden md:inline-flex"}`}>
      {contextPercent(context)}% full
    </span>
  );
};

type SessionItemProps = Pick<SessionsTableProps, "onOpen" | "onAskUpdate"> & { sessionRow: SessionRow; onStop: () => void; onRename: () => void };

const SessionItem = ({ sessionRow, onOpen, onAskUpdate, onStop, onRename }: SessionItemProps) => {
  const { machineId, machineName, sessionId, name, path, state, isMachineConnected, loop, status, link, isSelfStarted, account, manager } = sessionRow;
  const { shown, dismiss } = useProgressShown();
  const progress = sessionRow.progress && isProgressVisible(shown, sessionKey(machineId, sessionId), sessionRow.progress.id) ? sessionRow.progress : null;
  return (
    <Row
      name={name}
      href={buildLocationPath({ pageKind: "sessions", machineName, sessionId })}
      onOpen={() => onOpen(sessionRow)}
      marks={
        <span className="inline-flex shrink-0 items-center gap-(--slag-space-3) text-muted-foreground">
          {loop && !loop.hasEnded && <RepeatIcon role="img" aria-label="Loop running" className="size-3.5" />}
          <SessionMarks link={link} isSelfStarted={isSelfStarted} manager={manager} />
          {account && <AccountTag account={account} />}
        </span>
      }
      aside={
        <>
          {isMachineConnected && state === "starting" && <span className="tag">Starting</span>}
          <ContextUse sessionRow={sessionRow} />
        </>
      }
      menu={
        <ActionMenu
          label={`${name} actions`}
          actions={[
            { label: "Ask for an update", icon: RefreshCwIcon, isDisabled: !isMachineConnected, onChoose: () => onAskUpdate(sessionRow) },
            { label: "Rename", icon: PencilIcon, isDisabled: !isMachineConnected, onChoose: onRename },
            ...(progress ? [{ label: "Dismiss progress", icon: XIcon, onChoose: () => dismiss(sessionKey(machineId, sessionId), progress.id) }] : []),
            { label: "Stop", icon: SquareIcon, isDisabled: !isMachineConnected, isDestructive: true, onChoose: onStop },
          ]}
        />
      }
    >
      <bdi className="truncate text-sm text-muted-foreground" title={path}>
        {placeOf(sessionRow)}
      </bdi>
      {status && <SessionStatusNote status={status} />}
      {progress && (
        <ProgressMeter
          bar={overallProgress(progress.bars)}
          label={`${name} progress`}
          className={`mt-(--slag-space-2) w-full md:max-w-[233px] ${isProgressOld(progress, loop, state) ? "opacity-50" : ""}`}
        />
      )}
    </Row>
  );
};

export const SessionsTable = ({ machines, notice, onOpen, onStop, onRename, onAskUpdate, ...startControls }: SessionsTableProps) => {
  const sessionRows = buildSessionRows(machines ?? []);
  const [stopping, setStopping] = useState<SessionRow | null>(null);
  const [renaming, setRenaming] = useState<SessionRow | null>(null);

  return (
    <PageBody
      actions={
        <>
          {notice && (
            <p role="alert" className="mr-auto text-sm text-destructive">
              {notice}
            </p>
          )}
          <StartSessionDialog machines={machines ?? []} {...startControls} />
        </>
      }
    >
      <StartTroubles starts={unseenTrouble(startControls.starts)} onDismiss={startControls.onForget} />
      {machines !== null && sessionRows.length === 0 && <EmptyPage>No sessions</EmptyPage>}
      {groupSessionRows(sessionRows).map(({ group, rows }) => (
        <Section key={group} title={group} count={rows.length} mark={<Block fill={GROUP_MARKS[group].fill} className={GROUP_MARKS[group].color} />}>
          {rows.map((sessionRow) => (
            <SessionItem
              key={`${sessionRow.machineId}:${sessionRow.sessionId}`}
              sessionRow={sessionRow}
              onOpen={onOpen}
              onAskUpdate={onAskUpdate}
              onStop={() => setStopping(sessionRow)}
              onRename={() => setRenaming(sessionRow)}
            />
          ))}
        </Section>
      ))}
      <StopSessionDialog
        name={stopping?.name ?? null}
        onClose={() => setStopping(null)}
        onStop={() => {
          if (stopping) onStop(stopping);
          setStopping(null);
        }}
      />
      <RenameDialog
        title="Rename session"
        currentName={renaming?.name ?? null}
        onClose={() => setRenaming(null)}
        onRename={async (typed) => {
          const name = toSessionName(typed);
          if (!name) return "Type a name";
          return renaming && onRename(renaming, name) ? null : "Not connected";
        }}
      />
    </PageBody>
  );
};
