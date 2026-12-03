import { ChevronLeftIcon, ChevronRightIcon, FolderDotIcon, FolderIcon, HistoryIcon, PencilIcon, RefreshCwIcon } from "lucide-react";
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { LIMITS, joinPlacePath, type MachineSummary } from "talos-shared";
import { renameFolder } from "@/api";
import { Loading } from "@/components/blocks";
import { IconButton } from "@/components/icon-button";
import { PageLink } from "@/components/page-link";
import { RenameDialog } from "@/components/rename-dialog";
import { EmptyPage, PageBody, Row, Section } from "@/components/row-list";
import { StartSessionDialog, type StartControls } from "@/components/start-session-dialog";
import { StartTroubles } from "@/components/start-troubles";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { SEARCH_WAIT_MS } from "@/constants";
import { addedChildNames, buildTopFolderRows, findColumnSteps, findColumnWindow, folderAtPath, namesWithPicked, startTargetFor, type ColumnStep } from "@/folder-columns";
import { childOf, isLongList, listKey, placeKey, viewList, type FolderAddress, type FolderLists, type ListAsk, type PlaceTarget } from "@/folder-lists";
import { buildRecentFolderRows } from "@/folder-rows";
import { useIsMobile } from "@/hooks/use-mobile";
import { buildLocationPath, folderLocation, type PageLocation } from "@/hooks/use-page-path";
import { unseenTrouble } from "@/session-starts";

const PLACEHOLDER_ROWS = [0, 1, 2];
const MESSAGE_STYLE = "border-y py-(--slag-space-6) text-center text-muted-foreground";
const COLUMNS_SHOWN = { phone: 2, wide: 5 };
const ICON_STYLE = "size-4 shrink-0 text-muted-foreground";

// The place a column lists, kept the same while it is: a renamed folder at
// the same path is another place.
const targetKeyOf = (target: PlaceTarget) => `${placeKey(target)}:${target.place.folderName}`;

type ColumnRowProps = {
  name: string;
  location: PageLocation;
  onOpenPage: (location: PageLocation) => void;
  icon: ReactNode;
  // Picked in its column, and whether it's the deepest picked: where you are.
  isPicked: boolean;
  isHere: boolean;
  title?: string;
  description?: string;
};

const ColumnRow = ({ name, location, onOpenPage, icon, isPicked, isHere, title, description }: ColumnRowProps) => (
  <li>
    <PageLink
      href={buildLocationPath(location)}
      onOpen={() => onOpenPage(location)}
      aria-current={isHere ? "page" : isPicked ? "true" : undefined}
      aria-description={description}
      title={title}
      className="flex min-h-11 items-center gap-(--slag-space-3) px-(--slag-space-3) text-sm font-medium hover:bg-muted aria-[current]:bg-muted aria-[current=page]:shadow-[inset_2px_0_0_var(--color-brand)] md:min-h-(--slag-space-6)"
    >
      {icon}
      <bdi className="min-w-0 truncate">{name}</bdi>
      <ChevronRightIcon className="ml-auto hidden size-4 shrink-0 text-muted-foreground md:block" aria-hidden />
    </PageLink>
  </li>
);

// The recent folders, newest first, each with its machine and whole path.
const RecentTable = ({ machines, onOpenPage }: { machines: MachineSummary[]; onOpenPage: (location: PageLocation) => void }) => (
  <PageBody>
    <Section title="Recent">
      {buildRecentFolderRows(machines).map(({ machineId, path, address }) => {
        const location = folderLocation(address);
        return (
          <Row
            key={`${machineId}:${path}`}
            name={address.subfolderPath.at(-1) ?? address.folderName}
            href={buildLocationPath(location)}
            onOpen={() => onOpenPage(location)}
            icon={<HistoryIcon className={ICON_STYLE} aria-hidden />}
            aside={<ChevronRightIcon className="size-4" aria-hidden />}
          >
            <bdi className="truncate font-mono text-sm text-muted-foreground" title={path}>
              {address.machineName}: {path}
            </bdi>
          </Row>
        );
      })}
    </Section>
  </PageBody>
);

type FirstColumnProps = { machines: MachineSummary[]; topStep: ColumnStep | undefined; isHere: boolean; onOpenPage: (location: PageLocation) => void };

// Each machine's top folders.
const FirstColumn = ({ machines, topStep, isHere, onOpenPage }: FirstColumnProps) => {
  const topRows = buildTopFolderRows(machines);
  // Each machine once, at its first folder.
  const machinesWithFolders = topRows.filter(({ machineId }, index) => topRows.findIndex((row) => row.machineId === machineId) === index);
  const topAddress = topStep?.address;
  return (
    <>
      {machinesWithFolders.map((machine) => (
        <Section key={machine.machineId} title={machine.isMachineConnected ? machine.machineName : `${machine.machineName} · Offline`}>
          {topRows
            .filter(({ machineId }) => machineId === machine.machineId)
            .map(({ machineName, folderName, path }) => {
              const isPicked = topAddress?.machineName === machineName && topAddress.folderName === folderName;
              return (
                <ColumnRow
                  key={folderName}
                  name={folderName}
                  title={path}
                  location={folderLocation({ machineName, folderName, subfolderPath: [] })}
                  onOpenPage={onOpenPage}
                  icon={<FolderIcon className={ICON_STYLE} aria-hidden />}
                  isPicked={isPicked}
                  isHere={isPicked && isHere}
                />
              );
            })}
        </Section>
      ))}
    </>
  );
};

type FolderListProps = {
  address: FolderAddress;
  names: string[];
  // Joined by "/", which no name can hold, so the list isn't drawn again for every report.
  addedNamesText: string;
  pickedName: string | null;
  isHere: boolean;
  isDimmed: boolean;
  onOpenPage: (location: PageLocation) => void;
};

// Drawn again only when these change, not for each report or typed letter: it
// can hold thousands of rows.
const FolderList = memo(({ address, names, addedNamesText, pickedName, isHere, isDimmed, onOpenPage }: FolderListProps) => {
  const addedNames = new Set(addedNamesText.split("/"));
  return (
    <ul className={`border-b *:border-t ${isDimmed ? "opacity-50" : ""}`} aria-label={address.subfolderPath.at(-1) ?? address.folderName}>
      {names.map((name) => {
        const isAdded = addedNames.has(name);
        const Icon = isAdded ? FolderDotIcon : FolderIcon;
        return (
          <ColumnRow
            key={name}
            name={name}
            location={folderLocation({ ...address, subfolderPath: [...address.subfolderPath, name] })}
            onOpenPage={onOpenPage}
            icon={<Icon className={ICON_STYLE} aria-hidden />}
            title={isAdded ? "Added folder" : undefined}
            description={isAdded ? "Added folder" : undefined}
            isPicked={name === pickedName}
            isHere={name === pickedName && isHere}
          />
        );
      })}
    </ul>
  );
});

type ListColumnProps = {
  step: ColumnStep;
  machine: MachineSummary;
  folderLists: FolderLists;
  isPageConnected: boolean;
  search: string;
  pickedName: string | null;
  // The picked name is the deepest picked folder: where you are.
  isPickedHere: boolean;
  // The deepest picked folder's column: the one the toolbar is about.
  isDeepest: boolean;
  onAsk: (ask: ListAsk) => void;
  onOpenPage: (location: PageLocation) => void;
};

// One picked folder's subfolders.
const ListColumn = ({ step, machine, folderLists, isPageConnected, search, pickedName, isPickedHere, isDeepest, onAsk, onOpenPage }: ListColumnProps) => {
  const isReachable = isPageConnected && machine.isConnected;
  const steadyTarget = useMemo(() => step.target, [targetKeyOf(step.target)]);
  const key = listKey(step.target, search);
  const list = folderLists.lists[key];
  // Asked again each time it's the deepest, on every search and reconnect. One
  // above it is asked only if it has no list yet: it was shown on the way down.
  const hasList = list !== undefined;
  useEffect(() => {
    if (isReachable && (isDeepest || !hasList)) onAsk({ target: steadyTarget, search, isAhead: false });
    // Not on hasList: a list arriving is no reason to ask again.
  }, [isReachable, machine.areFoldersReady, onAsk, search, steadyTarget, isDeepest]);

  const view = viewList({ list, request: folderLists.requests[key], isSearch: search !== "", isPageConnected, isMachineConnected: machine.isConnected });
  const names = view.names && namesWithPicked(view.names, pickedName);
  const countText = view.isLoading ? "Loading" : `${view.names?.length ?? 0} folder${view.names?.length === 1 ? "" : "s"}`;
  const statusText = view.isProblem ? "" : (view.message ?? countText);
  return (
    <>
      {/* Only the deepest column's news is read out. */}
      <p role={isDeepest ? "status" : undefined} className={view.message && !view.isProblem ? MESSAGE_STYLE : "sr-only"}>
        {statusText}
      </p>
      <p role={isDeepest ? "alert" : undefined} className={view.isProblem ? MESSAGE_STYLE : "sr-only"}>
        {view.isProblem ? view.message : ""}
      </p>
      {view.isLoading && (
        <div className="flex flex-col gap-(--slag-space-5) border-y py-(--slag-space-5)" aria-hidden>
          {PLACEHOLDER_ROWS.map((row) => (
            <div key={row} className="block-none h-[calc(var(--dot)*7)] w-1/2 text-input" />
          ))}
        </div>
      )}
      {names && names.length > 0 && (
        <FolderList
          address={step.address}
          names={names}
          addedNamesText={addedChildNames(machine.folders ?? [], step.path).join("/")}
          pickedName={pickedName}
          isHere={isPickedHere}
          isDimmed={view.isDimmed}
          onOpenPage={onOpenPage}
        />
      )}
      {view.hasMore && view.names && view.names.length > 0 && (
        <Button
          variant="outline"
          className="h-11 shrink-0 aria-disabled:opacity-50 md:h-9"
          disabled={!isReachable}
          aria-disabled={!view.canRefresh}
          onClick={() => view.canRefresh && onAsk({ target: steadyTarget, search, after: view.names?.at(-1), isAhead: false })}
        >
          Show more
        </Button>
      )}
    </>
  );
};

// An address that leads nowhere, or isn't known yet.
const PlaceholderColumn = ({ state }: { state: "loading" | "offline" | "none" }) =>
  state === "loading" ? (
    PLACEHOLDER_ROWS.map((row) => <div key={row} className="block-none h-[calc(var(--dot)*7)] w-1/2 text-input" aria-hidden />)
  ) : (
    <p role={state === "none" ? "alert" : "status"} className={MESSAGE_STYLE}>
      {state === "none" ? "No such folder" : "Offline"}
    </p>
  );

type FolderColumnsProps = StartControls & {
  machines: MachineSummary[] | null;
  // Missing: /folders itself. Null: an address that can't be a folder's.
  address: FolderAddress | null | undefined;
  folderLists: FolderLists;
  isPageConnected: boolean;
  onAsk: (ask: ListAsk) => void;
  onLoadAhead: (targets: readonly PlaceTarget[]) => void;
};

// The Folders page: columns from the first one down to the address, with the
// deepest picked folder's controls above them. Folders are added on each
// machine with `talos folders add`; here they're opened and renamed.
export const FolderColumns = (props: FolderColumnsProps) => {
  const { machines, address, folderLists, isPageConnected, onAsk, onLoadAhead, ...startControls } = props;
  const { onOpenPage, starts } = startControls;
  const machineList = machines ?? [];
  const found = address === undefined ? null : findColumnSteps(machines, address);
  const place = typeof found === "object" ? found : null;
  const steps = place?.steps ?? [];
  const deepest = steps.at(-1);
  const deepestKey = deepest ? targetKeyOf(deepest.target) : "";

  // A search belongs to the place it was typed in.
  const [typed, setTyped] = useState({ placeKey: "", text: "" });
  const [settled, setSettled] = useState({ placeKey: "", text: "" });
  const typedSearch = typed.placeKey === deepestKey ? typed.text : "";
  const search = settled.placeKey === deepestKey ? settled.text : "";
  useEffect(() => {
    const timer = setTimeout(() => setSettled({ placeKey: deepestKey, text: typedSearch.trim() }), SEARCH_WAIT_MS);
    return () => clearTimeout(timer);
  }, [typedSearch, deepestKey]);

  const machine = place?.machine;
  const isReachable = isPageConnected && machine?.isConnected === true;
  const deepestView =
    deepest && machine
      ? viewList({
          list: folderLists.lists[listKey(deepest.target, search)],
          request: folderLists.requests[listKey(deepest.target, search)],
          isSearch: search !== "",
          isPageConnected,
          isMachineConnected: machine.isConnected,
        })
      : null;
  // Remembered too: enough searches push the whole list out of memory, and
  // the search box has to stay.
  const longPlaceKey = useRef<string | null>(null);
  if (deepest && isLongList(folderLists.lists[listKey(deepest.target, "")])) longPlaceKey.current = deepestKey;
  const hasSearch = deepest !== undefined && (longPlaceKey.current === deepestKey || typedSearch !== "");

  // One layer ahead of what's deepest: the top folders on /folders, else the
  // deepest folder's subfolders.
  // Set again only when the folders themselves change, not on every report.
  const topTargetsText = address === undefined ? JSON.stringify(buildTopFolderRows(machineList).map(({ target }) => target)) : "";
  useEffect(() => {
    if (!topTargetsText) return;
    onLoadAhead(JSON.parse(topTargetsText) as PlaceTarget[]);
    return () => onLoadAhead([]);
  }, [topTargetsText, onLoadAhead]);
  const steadyDeepest = useMemo(() => deepest?.target, [deepestKey]);
  const aheadNames = deepestView?.names;
  useEffect(() => {
    if (!steadyDeepest) return;
    onLoadAhead((aheadNames ?? []).map((name) => childOf(steadyDeepest, name)));
    return () => onLoadAhead([]);
  }, [aheadNames, onLoadAhead, steadyDeepest]);

  const columns: { key: string; content: ReactNode }[] = [
    { key: "first", content: <FirstColumn machines={machineList} topStep={steps[0]} isHere={steps.length === 1} onOpenPage={onOpenPage} /> },
    ...(machine
      ? steps.map((step, index) => ({
          key: targetKeyOf(step.target),
          content: (
            <ListColumn
              step={step}
              machine={machine}
              folderLists={folderLists}
              isPageConnected={isPageConnected}
              search={step === deepest ? search : ""}
              pickedName={steps[index + 1]?.address.subfolderPath.at(-1) ?? null}
              isPickedHere={index === steps.length - 2}
              isDeepest={step === deepest}
              onAsk={onAsk}
              onOpenPage={onOpenPage}
            />
          ),
        }))
      : []),
    ...(typeof found === "string" ? [{ key: "placeholder", content: <PlaceholderColumn state={found} /> }] : []),
  ];

  // The newest columns are in view; the pager moves back from them until the address changes.
  const isPhone = useIsMobile();
  const addressText = JSON.stringify(address ?? null);
  const [pager, setPager] = useState({ addressText, shiftBack: 0 });
  const shiftBack = pager.addressText === addressText ? pager.shiftBack : 0;
  const shown = findColumnWindow(columns.length, isPhone ? COLUMNS_SHOWN.phone : COLUMNS_SHOWN.wide, shiftBack);
  const movePager = (change: number) => setPager({ addressText, shiftBack: shiftBack + change });

  // Two tabs: the folders as columns, and the recent ones as a list with their paths.
  const [tab, setTab] = useState("folders");
  const hasRecent = buildRecentFolderRows(machineList).length > 0;
  const isRecentShown = tab === "recent" && hasRecent;
  const openFromRecent = (location: PageLocation) => {
    setTab("folders");
    onOpenPage(location);
  };

  const addedFolder = machine && deepest ? folderAtPath(machine.folders ?? [], deepest.path) : null;
  const [isRenaming, setIsRenaming] = useState(false);
  const startTarget = machine && deepest ? (startTargetFor(machine, deepest.path) ?? deepest.target) : null;
  const troubles = startTarget ? unseenTrouble(starts).filter((start) => placeKey(start.target) === placeKey(startTarget)) : [];
  // Turned off for real only when nothing can be asked: a disabled button loses
  // the focus, so while one is loading it only looks and says it's off.
  const canRefresh = deepestView?.canRefresh === true;

  const renameAddedFolder = async (name: string) => {
    if (!machine || !addedFolder) return null;
    const problem = await renameFolder(machine.machineId, addedFolder.folderName, name);
    // An address that names the folder follows it.
    if (problem === null && address && address.folderName === addedFolder.folderName) onOpenPage(folderLocation({ ...address, folderName: name }));
    return problem;
  };

  if (address === undefined && machineList.every(({ folders }) => !folders?.length)) {
    return (
      <div className="flex centered-page flex-col px-(--slag-space-5) pb-(--slag-space-6)">
        <EmptyPage>No folders</EmptyPage>
      </div>
    );
  }

  return (
    <div className="flex centered-page min-h-0 flex-1 flex-col gap-(--slag-space-4) px-(--slag-space-5)">
      <StartTroubles starts={troubles} onOpenPage={onOpenPage} onDismiss={startControls.onForget} />
      {(address !== undefined || shown.canGoBack || shown.canGoForward || hasRecent) && (
        <div className="flex min-h-11 flex-wrap items-center gap-2">
          {hasRecent && (
            <Tabs value={isRecentShown ? "recent" : "folders"} onValueChange={setTab}>
              <TabsList>
                <TabsTrigger value="folders" className="min-h-11 md:min-h-0">Folders</TabsTrigger>
                <TabsTrigger value="recent" className="min-h-11 md:min-h-0">Recent</TabsTrigger>
              </TabsList>
            </Tabs>
          )}
          {!isRecentShown && (shown.canGoBack || shown.canGoForward) && (
            <div className="-ml-(--slag-space-3) flex">
              <IconButton label="Columns before" icon={<ChevronLeftIcon />} className="size-11 md:size-8" disabled={!shown.canGoBack} onClick={() => movePager(1)} />
              <IconButton label="Columns after" icon={<ChevronRightIcon />} className="size-11 md:size-8" disabled={!shown.canGoForward} onClick={() => movePager(-1)} />
            </div>
          )}
          {!isRecentShown && hasSearch && (
            <Input
              type="search"
              value={typedSearch}
              maxLength={LIMITS.maxSubfolderSearchLength}
              onChange={(event) => setTyped({ placeKey: deepestKey, text: event.target.value })}
              placeholder="Search"
              aria-label="Search"
              autoComplete="off"
              className="h-11 min-w-40 flex-1 md:h-9"
            />
          )}
          <div className={`ml-auto flex items-center gap-2 ${isRecentShown ? "hidden" : ""}`}>
            {addedFolder && (
              <IconButton label={`Rename ${addedFolder.folderName}`} icon={<PencilIcon />} className="size-11 md:size-8" onClick={() => setIsRenaming(true)} />
            )}
            {address !== undefined && (
              <IconButton
                label="Refresh"
                icon={isReachable && deepestView && !canRefresh ? <Loading /> : <RefreshCwIcon />}
                className="size-11 aria-disabled:opacity-50 md:size-8"
                disabled={!isReachable || !deepestView}
                aria-disabled={!canRefresh}
                onClick={() => deepest && canRefresh && onAsk({ target: deepest.target, search, isAhead: false, isFresh: true })}
              />
            )}
            {machine && startTarget && deepestView && (
              <StartSessionDialog key={deepestKey} machines={[machine]} target={startTarget} isDisabled={!deepestView.canStart} {...startControls} />
            )}
          </div>
        </div>
      )}
      {isRecentShown && <RecentTable machines={machineList} onOpenPage={openFromRecent} />}
      <div className={`grid min-h-0 flex-1 grid-cols-2 md:grid-cols-5 ${isRecentShown ? "hidden" : ""}`}>
        {columns.slice(shown.start, shown.end).map(({ key, content }, index) => (
          <div
            key={key}
            data-slot="folder-column"
            className={`flex min-h-0 min-w-0 flex-col gap-(--slag-space-4) overflow-y-auto overscroll-contain pb-(--slag-space-6) ${index > 0 ? "border-l pl-(--slag-space-3)" : ""} ${index < shown.end - shown.start - 1 ? "pr-(--slag-space-3)" : ""}`}
          >
            {content}
          </div>
        ))}
      </div>
      <RenameDialog
        title="Rename folder"
        currentName={isRenaming ? (addedFolder?.folderName ?? null) : null}
        onClose={() => setIsRenaming(false)}
        onRename={renameAddedFolder}
      />
    </div>
  );
};
