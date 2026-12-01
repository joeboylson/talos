import { ArrowUpIcon, ChevronRightIcon, FolderIcon, RefreshCwIcon } from "lucide-react";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { LIMITS, type MachineSummary } from "talos-shared";
import { Loading } from "@/components/blocks";
import { IconButton } from "@/components/icon-button";
import { PageLink } from "@/components/page-link";
import { StartSessionDialog, type StartControls } from "@/components/start-session-dialog";
import { StartTroubles } from "@/components/start-troubles";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SEARCH_WAIT_MS } from "@/constants";
import { childOf, isLongList, listKey, placeKey, viewList, type FolderAddress, type FolderLists, type ListAsk, type PlaceTarget } from "@/folder-lists";
import { buildLocationPath, folderLocation, type PageLocation } from "@/hooks/use-page-path";
import { unseenTrouble } from "@/session-starts";

const PLACEHOLDER_ROWS = [0, 1, 2];
const MESSAGE_STYLE = "border-y py-(--slag-space-7) text-center text-muted-foreground";

type FolderViewProps = StartControls & {
  address: FolderAddress;
  machine: MachineSummary;
  target: PlaceTarget;
  folderLists: FolderLists;
  isPageConnected: boolean;
  onAsk: (ask: ListAsk) => void;
  onLoadAhead: (targets: readonly PlaceTarget[]) => void;
};

// Up from a folder, and Folders from the top one. Never the browser's
// history, which could leave Talos.
export const upFrom = ({ machineName, folderName, subfolderPath }: FolderAddress): PageLocation =>
  subfolderPath.length > 0
    ? folderLocation({ machineName, folderName, subfolderPath: subfolderPath.slice(0, -1) })
    : { pageKind: "folders", machineName: null, sessionName: null };

type FolderListProps = { address: FolderAddress; names: string[]; isDimmed: boolean; onOpenPage: (location: PageLocation) => void };

// Drawn again only when these change, not for each report or typed letter: it
// can hold thousands of rows.
const FolderList = memo(({ address, names, isDimmed, onOpenPage }: FolderListProps) => (
  <ul className={`border-b *:border-t ${isDimmed ? "opacity-50" : ""}`} aria-label="Folders">
    {names.map((name) => {
      const location = folderLocation({ ...address, subfolderPath: [...address.subfolderPath, name] });
      return (
        <li key={name}>
          <PageLink
            href={buildLocationPath(location)}
            onOpen={() => onOpenPage(location)}
            className="flex min-h-(--slag-space-7) items-center gap-(--slag-space-4) font-medium hover:bg-muted"
          >
            <FolderIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <bdi className="min-w-0 truncate">{name}</bdi>
            <ChevronRightIcon className="ml-auto size-4 shrink-0 text-muted-foreground" aria-hidden />
          </PageLink>
        </li>
      );
    })}
  </ul>
));

// One folder's subfolders, as a simple list. Shown with a key of its place, so
// another place (or the same name at another path) starts afresh: its search
// and dialog go with it.
export const FolderView = (props: FolderViewProps) => {
  const { address, machine, target, folderLists, isPageConnected, onAsk, onLoadAhead, ...startControls } = props;
  const { onOpenPage, starts } = startControls;
  const [typedSearch, setTypedSearch] = useState("");
  const [search, setSearch] = useState("");

  useEffect(() => {
    const timer = setTimeout(() => setSearch(typedSearch.trim()), SEARCH_WAIT_MS);
    return () => clearTimeout(timer);
  }, [typedSearch]);

  // Asked again on every visit, search and reconnect; what's remembered shows
  // meanwhile. The target is the same place for as long as this is shown.
  const isReachable = isPageConnected && machine.isConnected;
  const targetKey = `${placeKey(target)}:${target.place.folderName}`;
  const steadyTarget = useMemo(() => target, [targetKey]);
  useEffect(() => {
    if (isReachable) onAsk({ target: steadyTarget, search, isAhead: false });
  }, [isReachable, machine.areFoldersReady, onAsk, search, steadyTarget]);

  const key = listKey(target, search);
  const list = folderLists.lists[key];
  const request = folderLists.requests[key];
  const view = viewList({ list, request, isSearch: search !== "", isPageConnected, isMachineConnected: machine.isConnected });
  const names = view.names;
  // Remembered here too: enough searches push the whole list out of memory, and
  // the search box has to stay.
  const hasBeenLong = useRef(false);
  if (isLongList(folderLists.lists[listKey(target, "")])) hasBeenLong.current = true;

  useEffect(() => {
    onLoadAhead((names ?? []).map((name) => childOf(steadyTarget, name)));
    return () => onLoadAhead([]);
  }, [names, onLoadAhead, steadyTarget]);

  // Turned off for real only when nothing can be asked: a disabled button loses
  // the focus, so while one is loading it only looks and says it's off.
  const whileAsking = { disabled: !isReachable, "aria-disabled": !view.canRefresh };
  const troubles = unseenTrouble(starts).filter((start) => placeKey(start.target) === placeKey(target));

  return (
    <div className="flex centered-page flex-col gap-(--slag-space-5) px-(--slag-space-5) pb-(--slag-space-6)">
      <StartTroubles starts={troubles} onOpenPage={onOpenPage} onDismiss={startControls.onForget} />
      <div className="flex items-center gap-2">
        <IconButton label="Up" icon={<ArrowUpIcon />} className="-ml-(--slag-space-4) size-11 md:size-8" onClick={() => onOpenPage(upFrom(address))} />
        <div className="ml-auto flex items-center gap-2">
          <IconButton
            label="Refresh"
            icon={isReachable && !view.canRefresh ? <Loading /> : <RefreshCwIcon />}
            className="size-11 aria-disabled:opacity-50 md:size-8"
            {...whileAsking}
            onClick={() => view.canRefresh && onAsk({ target: steadyTarget, search, isAhead: false, isFresh: true })}
          />
          <StartSessionDialog machines={[machine]} target={target} isDisabled={!view.canStart} {...startControls} />
        </div>
      </div>
      {(hasBeenLong.current || typedSearch !== "") && (
        <Input
          type="search"
          value={typedSearch}
          maxLength={LIMITS.maxSubfolderSearchLength}
          onChange={(event) => setTypedSearch(event.target.value)}
          placeholder="Search"
          aria-label="Search"
          autoComplete="off"
          className="h-11 md:h-9"
        />
      )}
      <p role="status" className={view.message && !view.isProblem ? MESSAGE_STYLE : "sr-only"}>
        {view.isProblem ? "" : (view.message ?? (view.isLoading ? "Loading" : `${names?.length ?? 0} folder${names?.length === 1 ? "" : "s"}`))}
      </p>
      <p role="alert" className={view.isProblem ? MESSAGE_STYLE : "sr-only"}>
        {view.isProblem ? view.message : ""}
      </p>
      {view.isLoading && (
        <div className="flex flex-col gap-(--slag-space-5) border-y py-(--slag-space-5)" aria-hidden>
          {PLACEHOLDER_ROWS.map((row) => (
            <div key={row} className="block-none h-[calc(var(--dot)*7)] w-1/2 text-input" />
          ))}
        </div>
      )}
      {names && names.length > 0 && <FolderList address={address} names={names} isDimmed={view.isDimmed} onOpenPage={onOpenPage} />}
      {view.hasMore && names && names.length > 0 && (
        <Button
          variant="outline"
          className="h-11 aria-disabled:opacity-50 md:h-9"
          {...whileAsking}
          onClick={() => view.canRefresh && onAsk({ target: steadyTarget, search, after: names.at(-1), isAhead: false })}
        >
          Show more
        </Button>
      )}
    </div>
  );
};

// A folder's address that leads nowhere, or isn't known yet.
export const FolderPlaceholder = ({ state, onUp }: { state: "loading" | "offline" | "none"; onUp: () => void }) => (
  <div className="flex centered-page flex-col gap-(--slag-space-5) px-(--slag-space-5) pb-(--slag-space-6)">
    <div className="flex items-center justify-between">
      <IconButton label="Up" icon={<ArrowUpIcon />} className="-ml-(--slag-space-4) size-11 md:size-8" onClick={onUp} />
      {/* Always off: there's no place here to list yet. */}
      <IconButton label="Refresh" icon={<RefreshCwIcon />} className="size-11 md:size-8" disabled />
    </div>
    {state === "loading" ? (
      PLACEHOLDER_ROWS.map((row) => <div key={row} className="block-none h-[calc(var(--dot)*7)] w-1/2 text-input" />)
    ) : (
      <p role={state === "none" ? "alert" : "status"} className={MESSAGE_STYLE}>
        {state === "none" ? "No such folder" : "Offline"}
      </p>
    )}
  </div>
);
