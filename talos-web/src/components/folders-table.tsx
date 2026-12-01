import { ChevronRightIcon, FolderIcon, HistoryIcon, PencilIcon } from "lucide-react";
import { useEffect, useState } from "react";
import type { MachineSummary } from "talos-shared";
import { renameFolder } from "@/api";
import { IconButton } from "@/components/icon-button";
import { EmptyPage, PageBody, Row, Section } from "@/components/row-list";
import { RenameDialog } from "@/components/rename-dialog";
import type { PlaceTarget } from "@/folder-lists";
import { buildFolderRows, buildRecentFolderRows, type FolderRow } from "@/folder-rows";
import { buildLocationPath, folderLocation, type PageLocation } from "@/hooks/use-page-path";

type FoldersTableProps = {
  machines: MachineSummary[];
  onOpenPage: (location: PageLocation) => void;
  onLoadAhead: (targets: readonly PlaceTarget[]) => void;
};

// Folders are added on each machine with `talos folders add`. Here they're
// opened and renamed; a folder's path never changes.
export const FoldersTable = ({ machines, onOpenPage, onLoadAhead }: FoldersTableProps) => {
  const folderRows = buildFolderRows(machines);
  const recentRows = buildRecentFolderRows(machines);
  // Each machine once, at its first folder.
  const machinesWithFolders = folderRows.filter(({ machineId }, index) => folderRows.findIndex((row) => row.machineId === machineId) === index);
  const [folderBeingRenamed, setFolderBeingRenamed] = useState<FolderRow | null>(null);

  // Set again only when the folders themselves change, not on every report.
  const targetsText = JSON.stringify(folderRows.map(({ target }) => target));
  useEffect(() => {
    onLoadAhead(JSON.parse(targetsText) as PlaceTarget[]);
    return () => onLoadAhead([]);
  }, [targetsText, onLoadAhead]);

  return (
    <PageBody>
      {recentRows.length > 0 && (
        <Section title="Recent">
          {recentRows.map(({ machineId, path, address }) => {
            const location = folderLocation(address);
            const names = [address.folderName, ...address.subfolderPath];
            return (
              <Row
                key={`${machineId}:${path}`}
                name={names.at(-1)!}
                href={buildLocationPath(location)}
                onOpen={() => onOpenPage(location)}
                icon={<HistoryIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />}
                aside={<ChevronRightIcon className="size-4" aria-hidden />}
              >
                <bdi className="truncate text-sm text-muted-foreground">{[address.machineName, ...names.slice(0, -1)].join(" / ")}</bdi>
              </Row>
            );
          })}
        </Section>
      )}
      {folderRows.length === 0 && <EmptyPage>No folders</EmptyPage>}
      {machinesWithFolders.map((machine) => (
        <Section key={machine.machineId} title={machine.isMachineConnected ? machine.machineName : `${machine.machineName} · Offline`}>
          {folderRows
            .filter(({ machineId }) => machineId === machine.machineId)
            .map((folderRow) => {
              const { machineName, folderName, path } = folderRow;
              const location = folderLocation({ machineName, folderName, subfolderPath: [] });
              return (
                <Row
                  key={folderName}
                  name={folderName}
                  href={buildLocationPath(location)}
                  onOpen={() => onOpenPage(location)}
                  icon={<FolderIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />}
                  menu={
                    <IconButton
                      label={`Rename ${folderName}`}
                      icon={<PencilIcon />}
                      className="size-11 text-muted-foreground md:size-8"
                      onClick={() => setFolderBeingRenamed(folderRow)}
                    />
                  }
                >
                  <bdi className="truncate font-mono text-sm text-muted-foreground" title={path}>
                    {path}
                  </bdi>
                </Row>
              );
            })}
        </Section>
      ))}
      <RenameDialog
        title="Rename folder"
        currentName={folderBeingRenamed?.folderName ?? null}
        onClose={() => setFolderBeingRenamed(null)}
        onRename={(name) =>
          renameFolder(folderBeingRenamed?.machineId ?? "", folderBeingRenamed?.folderName ?? "", name)
        }
      />
    </PageBody>
  );
};
