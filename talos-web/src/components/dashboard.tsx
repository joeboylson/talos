import { useCallback, useEffect, useRef, type CSSProperties } from "react";
import type { CurrentUserResponse, MachineSummary } from "talos-shared";
import { removeMachine, signOut } from "@/api";
import { AppSidebar } from "@/components/app-sidebar";
import { BoardArea } from "@/components/board-page";
import { BoardsList } from "@/components/boards-list";
import { BottomNav } from "@/components/bottom-nav";
import { FolderColumns } from "@/components/folder-columns";
import { MachinesTable } from "@/components/machines-table";
import { clearDrafts } from "@/components/message-composer";
import { QuickSwitch } from "@/components/quick-switch";
import { SessionView } from "@/components/session-view";
import { SessionsTable } from "@/components/sessions-table";
import { SettingsView } from "@/components/settings-view";
import { SiteHeader, type Crumb } from "@/components/site-header";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { VIEWS, type View } from "@/constants";
import { findDefaultFocus, focusDefaultOnClick } from "@/default-focus";
import type { FolderAddress } from "@/folder-lists";
import { useLocalStatus } from "@/hooks/use-local-status";
import { useRecentSessions } from "@/hooks/use-recent-sessions";
import { boardLocation, buildLocationPath, folderLocation, usePagePath, type BoardAddress } from "@/hooks/use-page-path";
import { useServerSocket } from "@/hooks/use-server-socket";
import { isStillThere } from "@/page-state";
import { findSessionRow, sessionKey, type SessionRow } from "@/session-rows";

const LAYOUT_SIZES = {
  "--sidebar-width": "var(--slag-space-10)",
  "--header-height": "var(--slag-space-7)",
} as CSSProperties;

export const Dashboard = ({ currentUser }: { currentUser: CurrentUserResponse }) => {
  const { pageLocation, openPage, hasMoved } = usePagePath();
  // Settings belong to the admin; anyone else at /settings sees their machines.
  const isHiddenSettings = pageLocation.pageKind === "settings" && !currentUser.isAdmin;
  const activeView = isHiddenSettings ? "machines" : pageLocation.pageKind;
  const serverSocket = useServerSocket();
  const { machines, notice, setNotice, leavePage, isConnected } = serverSocket;
  const localStatus = useLocalStatus();
  const machineList = machines ?? [];

  const openView = (pageKind: View) => openPage({ pageKind, machineName: null, sessionId: null });
  const openSession = ({ machineName, sessionId }: SessionRow) =>
    openPage({ pageKind: "sessions", machineName, sessionId });

  const { machineName: openMachineName, sessionId: openSessionId } = pageLocation;
  const isSessionOpen = activeView === "sessions" && openMachineName !== null && openSessionId !== null;
  const openSessionRow = isSessionOpen ? findSessionRow(machineList, openMachineName, openSessionId) : null;
  // Its sessions aren't known yet (the list hasn't come, or the server just
  // started and the machine hasn't reported), so it isn't "no such session" yet.
  const openMachine = machineList.find(({ machineName }) => machineName === openMachineName);
  const isOpenSessionLoading = machines === null || openMachine?.sessions === null;
  const openSessionKey = openSessionRow ? sessionKey(openSessionRow.machineId, openSessionRow.sessionId) : "";
  // An ended session's draft goes, by the same rule as its entries.
  useEffect(() => {
    if (machines) clearDrafts(isStillThere(machines));
  }, [machines]);
  const { takeReturned } = serverSocket;
  const takeOpenReturned = useCallback(() => takeReturned(openSessionKey), [takeReturned, openSessionKey]);
  // Missing: no folder is open. Null: its address can't be one.
  const openFolder = activeView === "folders" ? pageLocation.folder : undefined;
  const startControls = {
    starts: serverSocket.starts,
    onStart: serverSocket.startSession,
    onWatch: serverSocket.watchSessionStart,
    onForget: serverSocket.forgetSessionStart,
    onOpenPage: openPage,
  };
  // Folders › atlas / code › apps › web
  const folderCrumbs = (folder: FolderAddress): Crumb[] => {
    const { machineName, folderName, subfolderPath } = folder;
    const labels = [`${machineName} / ${folderName}`, ...subfolderPath];
    return labels.map((label, depth) =>
      depth === labels.length - 1 ? { label } : { label, onOpen: () => openPage(folderLocation({ ...folder, subfolderPath: subfolderPath.slice(0, depth) })) },
    );
  };
  // Boards › site › T3
  const openBoard = activeView === "boards" ? pageLocation.board : undefined;
  const boardCrumbs = ({ boardName, taskId }: BoardAddress): Crumb[] =>
    taskId === null ? [{ label: boardName }] : [{ label: boardName, onOpen: () => openPage(boardLocation({ boardName, taskId: null })) }, { label: taskId }];
  const crumbs: Crumb[] = openBoard
    ? [{ label: VIEWS.boards.title, onOpen: () => openView("boards") }, ...boardCrumbs(openBoard)]
    : openFolder
    ? [{ label: VIEWS.folders.title, onOpen: () => openView("folders") }, ...folderCrumbs(openFolder)]
    : isSessionOpen
      ? [
          { label: VIEWS.sessions.title, onOpen: () => openView("sessions") },
          { label: `${openMachineName} / ${openSessionRow?.name ?? ""}` },
        ]
      : [{ label: VIEWS[activeView].title }];

  // Only sessions that are still there can be switched to.
  const openVisit = isSessionOpen ? { machineName: openMachineName, sessionId: openSessionId } : null;
  const switchableSessions = useRecentSessions(openVisit).flatMap((visit) => {
    const row = findSessionRow(machineList, visit.machineName, visit.sessionId);
    return row ? [{ ...visit, name: row.name }] : [];
  });

  const openSessionName = openSessionRow?.name;
  // The browser tab names the open session, so it can be found among tabs.
  useEffect(() => {
    document.title = openSessionName ? `${openSessionName} · Talos` : "Talos";
  }, [openSessionName]);

  // Every page is inside one area that's always there. It takes the focus after
  // each move (not on the first page, or under an open dialog), and when what
  // had it is removed or turned off, so it's never lost.
  const pageArea = useRef<HTMLDivElement>(null);
  const focusPageArea = useCallback(() => {
    if (!document.querySelector('[role="dialog"][data-state="open"]')) (findDefaultFocus(pageArea.current) ?? pageArea.current)?.focus({ preventScroll: true });
  }, []);
  const pagePath = buildLocationPath(pageLocation);
  useEffect(() => leavePage(), [leavePage, pagePath]);
  useEffect(() => {
    if (hasMoved) focusPageArea();
  }, [focusPageArea, hasMoved, pagePath]);
  const lastFocused = useRef<Element | null>(null);
  // After every update, since any can do it. A button that was just turned off
  // can still look focused, so it counts too.
  useEffect(() => {
    const last = lastFocused.current;
    const { activeElement, body } = document;
    const isGone = last !== null && (!last.isConnected || last.matches(":disabled"));
    if (isGone && (activeElement === null || activeElement === body || activeElement === last)) focusPageArea();
  });

  // No "are you sure?": a removed machine just pairs again to come back.
  const handleRemove = (machine: MachineSummary) =>
    removeMachine(machine.machineId).catch(() => setNotice(`Couldn't remove ${machine.machineName}.`));

  const handleSignOut = async () => {
    await signOut();
    clearDrafts();
    location.reload();
  };

  return (
    <SidebarProvider style={LAYOUT_SIZES}>
      <AppSidebar
        currentUser={currentUser}
        activeView={activeView}
        onViewChange={openView}
        onSignOut={handleSignOut}
      />
      {/* A conversation, and each folder column, scrolls inside the page, so what's around it stays put. */}
      <SidebarInset
        onClick={focusDefaultOnClick}
        className={isSessionOpen || activeView === "folders" ? "h-dvh min-w-0" : "min-h-dvh min-w-0"}
      >
        <SiteHeader
          crumbs={crumbs}
          isLive={isConnected}
          currentUser={currentUser}
          onSignOut={handleSignOut}
          quickSwitch={<QuickSwitch sessions={switchableSessions} openSession={openVisit} onOpen={({ machineName, sessionId }) => openPage({ pageKind: "sessions", machineName, sessionId })} />}
        />
        <div
          ref={pageArea}
          // A dialog's own focus comes through here as well, though it's elsewhere.
          onFocus={({ target }) => {
            if (pageArea.current?.contains(target)) lastFocused.current = target;
          }}
          role="region"
          tabIndex={-1}
          aria-label={crumbs.at(-1)?.label}
          className={`flex min-h-0 flex-1 flex-col outline-none ${isSessionOpen ? "py-(--slag-space-4) pb-[max(var(--slag-space-4),env(safe-area-inset-bottom))]" : "py-(--slag-space-5) md:py-(--slag-space-6)"}`}
        >
          {activeView === "machines" && (
            <MachinesTable
              machines={machineList}
              roundTripMsByMachineId={serverSocket.roundTripMsByMachineId}
              localStatus={localStatus}
              notice={notice}
              canPing={isConnected}
              onPing={serverSocket.ping}
              onRemove={handleRemove}
            />
          )}
          {activeView === "folders" && (
            <FolderColumns
              machines={machines}
              address={openFolder}
              folderLists={serverSocket.folderLists}
              isPageConnected={isConnected}
              onAsk={serverSocket.askForList}
              onLoadAhead={serverSocket.setAheadTargets}
              {...startControls}
            />
          )}
          {activeView === "sessions" && !isSessionOpen && (
            <SessionsTable
              machines={machines}
              notice={notice}
              {...startControls}
              onOpen={openSession}
              onStop={({ machineId, sessionId }) => serverSocket.stopSession(machineId, sessionId)}
              onRename={({ machineId, sessionId }, name) => serverSocket.renameSession(machineId, sessionId, name)}
              onAskUpdate={({ machineId, sessionId }) => serverSocket.askForUpdate(machineId, sessionId)}
            />
          )}
          {isSessionOpen && (
            <SessionView
              sessionRow={openSessionRow}
              isLoading={isOpenSessionLoading}
              draftKey={openSessionKey}
              entries={serverSocket.entriesBySession[openSessionKey] ?? []}
              waitingPrompts={serverSocket.waitingPromptsBySession[openSessionKey] ?? []}
              notice={notice}
              onSend={(text, images) =>
                openSessionRow !== null && serverSocket.sendToSession(openSessionRow.machineId, openSessionRow.sessionId, text, images)
              }
              onAnswer={(outputId, choice) =>
                openSessionRow && serverSocket.answerOutput(openSessionRow.machineId, openSessionRow.sessionId, outputId, choice)
              }
              onInterrupt={() => openSessionRow && serverSocket.interruptSession(openSessionRow.machineId, openSessionRow.sessionId)}
              onSendNow={(messageId) => openSessionRow && serverSocket.sendWaitingNow(openSessionRow.machineId, openSessionRow.sessionId, messageId)}
              onHandOff={() => openSessionRow && serverSocket.handOffSession(openSessionRow.machineId, openSessionRow.sessionId)}
              onChangeHandoff={(settings) => openSessionRow && serverSocket.setHandoffSettings(openSessionRow.machineId, settings)}
              onSaveLoop={(change) => openSessionRow && serverSocket.saveLoop(openSessionRow.machineId, openSessionRow.sessionId, change)}
              onStopLoop={() => openSessionRow && serverSocket.stopLoop(openSessionRow.machineId, openSessionRow.sessionId)}
              onAnswerPermission={(toolUseId, isAllowed) =>
                openSessionRow && serverSocket.answerPermission(openSessionRow.machineId, openSessionRow.sessionId, toolUseId, isAllowed)
              }
              onAnswerQuestions={(toolUseId, answers) =>
                openSessionRow && serverSocket.answerQuestions(openSessionRow.machineId, openSessionRow.sessionId, toolUseId, answers)
              }
              onSetReplyLevel={(level) => openSessionRow && serverSocket.setReplyLevel(openSessionRow.machineId, openSessionRow.sessionId, level)}
              onRename={(name) => openSessionRow !== null && serverSocket.renameSession(openSessionRow.machineId, openSessionRow.sessionId, name)}
              onStop={() => {
                if (openSessionRow && serverSocket.stopSession(openSessionRow.machineId, openSessionRow.sessionId)) openView("sessions");
              }}
              onLoadImage={serverSocket.loadImage}
              returned={serverSocket.returnedBySession[openSessionKey]}
              onReturnedTaken={takeOpenReturned}
            />
          )}
          {activeView === "boards" && !openBoard && <BoardsList onOpenPage={openPage} />}
          {openBoard && <BoardArea address={openBoard} machines={machines} onOpenPage={openPage} onStopSession={serverSocket.stopSession} />}
          {activeView === "settings" && currentUser.isAdmin && <SettingsView />}
        </div>
        {/* A session needs the room, and its header goes back. */}
        {!isSessionOpen && <BottomNav currentUser={currentUser} activeView={activeView} onViewChange={openView} />}
      </SidebarInset>
    </SidebarProvider>
  );
};
