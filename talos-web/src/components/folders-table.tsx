import { PencilIcon } from "lucide-react";
import { useEffect, useState, type MouseEvent } from "react";
import type { MachineSummary } from "talos-shared";
import { renameFolder } from "@/api";
import { IconButton } from "@/components/icon-button";
import { PageLink } from "@/components/page-link";
import { RenameDialog } from "@/components/rename-dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { PlaceTarget } from "@/folder-lists";
import { buildFolderRows, type FolderRow } from "@/folder-rows";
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

// Folders are added on each machine with `talos folders add`. Here they're
// opened and renamed; a folder's path never changes.
export const FoldersTable = ({ machines, onOpenPage, onLoadAhead }: FoldersTableProps) => {
  const folderRows = buildFolderRows(machines);
  const [folderBeingRenamed, setFolderBeingRenamed] = useState<FolderRow | null>(null);

  // Set again only when the folders themselves change, not on every report.
  const targetsText = JSON.stringify(folderRows.map(({ target }) => target));
  useEffect(() => {
    onLoadAhead(JSON.parse(targetsText) as PlaceTarget[]);
    return () => onLoadAhead([]);
  }, [targetsText, onLoadAhead]);

  return (
    <div className="px-4 lg:px-6">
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
