import { ChevronRightIcon, HistoryIcon, PencilIcon } from "lucide-react";
import { useEffect, useState, type MouseEvent } from "react";
import type { MachineSummary } from "talos-shared";
import { renameFolder } from "@/api";
import { IconButton } from "@/components/icon-button";
import { PageLink } from "@/components/page-link";
import { RenameDialog } from "@/components/rename-dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { PlaceTarget } from "@/folder-lists";
import { buildFolderRows, buildRecentFolderRows, type FolderRow, type RecentFolderRow } from "@/folder-rows";
import { buildLocationPath, folderLocation, type PageLocation } from "@/hooks/use-page-path";

type FoldersTableProps = {
  machines: MachineSummary[];
  onOpenPage: (location: PageLocation) => void;
  onLoadAhead: (targets: readonly PlaceTarget[]) => void;
};

// Dragging across a path to copy it ends in a click too.
const isSelectingIn = ({ currentTarget }: MouseEvent): boolean => {
  const selection = getSelection();
  return selection !== null && !selection.isCollapsed && selection.containsNode(currentTarget as Element, true);
};

type RecentFoldersProps = { rows: RecentFolderRow[]; onOpenPage: (location: PageLocation) => void };

const RecentFolders = ({ rows, onOpenPage }: RecentFoldersProps) => (
  <ul className="divide-y overflow-hidden rounded-lg border" aria-label="Recent folders">
    {rows.map(({ machineId, path, address }) => {
      const location = folderLocation(address);
      const names = [address.folderName, ...address.subfolderPath];
      return (
        <li key={`${machineId}:${path}`}>
          <PageLink
            href={buildLocationPath(location)}
            onOpen={() => onOpenPage(location)}
            className="flex min-h-11 items-center gap-3 px-3 py-1 text-sm hover:bg-muted/50 focus-visible:bg-muted focus-visible:outline-none"
          >
            <HistoryIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span className="flex min-w-0 flex-col md:flex-row md:items-baseline md:gap-3">
              <bdi className="truncate font-medium">{names.at(-1)}</bdi>
              <bdi className="truncate text-muted-foreground">{[address.machineName, ...names.slice(0, -1)].join(" / ")}</bdi>
            </span>
            <ChevronRightIcon className="ml-auto size-4 shrink-0 text-muted-foreground" aria-hidden />
          </PageLink>
        </li>
      );
    })}
  </ul>
);

// Folders are added on each machine with `talos folders add`. Here they're
// opened and renamed; a folder's path never changes.
export const FoldersTable = ({ machines, onOpenPage, onLoadAhead }: FoldersTableProps) => {
  const folderRows = buildFolderRows(machines);
  const recentRows = buildRecentFolderRows(machines);
  const [folderBeingRenamed, setFolderBeingRenamed] = useState<FolderRow | null>(null);

  // Set again only when the folders themselves change, not on every report.
  const targetsText = JSON.stringify(folderRows.map(({ target }) => target));
  useEffect(() => {
    onLoadAhead(JSON.parse(targetsText) as PlaceTarget[]);
    return () => onLoadAhead([]);
  }, [targetsText, onLoadAhead]);

  return (
    <div className="flex flex-col gap-4 px-4 lg:px-6">
      {recentRows.length > 0 && <RecentFolders rows={recentRows} onOpenPage={onOpenPage} />}
      <div className="overflow-hidden rounded-lg border">
        <Table>
          <TableHeader className="bg-muted">
            <TableRow>
              <TableHead>Folder</TableHead>
              <TableHead className="hidden md:table-cell">Machine</TableHead>
              <TableHead className="hidden md:table-cell">Path</TableHead>
              <TableHead className="w-0" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {folderRows.length === 0 && (
              <TableRow>
                <TableCell colSpan={4} className="h-24 text-center text-muted-foreground">
                  No folders
                </TableCell>
              </TableRow>
            )}
            {folderRows.map((folderRow) => {
              const { machineId, machineName, folderName, path } = folderRow;
              const location = folderLocation({ machineName, folderName, subfolderPath: [] });
              return (
                <TableRow key={`${machineId}:${folderName}`} className="h-11 cursor-pointer" onClick={(event) => !isSelectingIn(event) && onOpenPage(location)}>
                  <TableCell className="font-medium">
                    <PageLink href={buildLocationPath(location)} onOpen={() => onOpenPage(location)} className="hover:underline">
                      {folderName}
                    </PageLink>
                    <div className="text-sm font-normal text-muted-foreground md:hidden">{machineName}</div>
                  </TableCell>
                  <TableCell className="hidden md:table-cell">{machineName}</TableCell>
                  <TableCell className="hidden font-mono text-sm text-muted-foreground md:table-cell">
                    <bdi>{path}</bdi>
                  </TableCell>
                  <TableCell onClick={(event) => event.stopPropagation()}>
                    <div className="flex justify-end">
                      <IconButton
                        label={`Rename ${folderName}`}
                        icon={<PencilIcon />}
                        className="size-11 md:size-9"
                        onClick={() => setFolderBeingRenamed(folderRow)}
                      />
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
      <RenameDialog
        title="Rename folder"
        currentName={folderBeingRenamed?.folderName ?? null}
        onClose={() => setFolderBeingRenamed(null)}
        onRename={(name) =>
          renameFolder(folderBeingRenamed?.machineId ?? "", folderBeingRenamed?.folderName ?? "", name)
        }
      />
    </div>
  );
};
