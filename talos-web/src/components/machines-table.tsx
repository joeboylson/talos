import { PencilIcon, RadioIcon, TrashIcon } from "lucide-react";
import { useState } from "react";
import { renameMachine } from "@/api";
import type { LocalStatus, MachineSummary } from "talos-shared";
import { MachineAccounts } from "@/components/account-usage";
import { ActionMenu } from "@/components/action-menu";
import { PairMachineDialog } from "@/components/pair-machine-dialog";
import { Block } from "@/components/blocks";
import { EmptyPage, PageBody } from "@/components/row-list";
import { RenameDialog } from "@/components/rename-dialog";
import { Button } from "@/components/ui/button";
import { formatRoundTrip } from "@/describe";

type MachinesTableProps = {
  machines: MachineSummary[];
  roundTripMsByMachineId: Record<string, number>;
  localStatus: LocalStatus | null;
  notice: string | null;
  canPing: boolean;
  onPing: (machineId?: string) => void;
  onRemove: (machine: MachineSummary) => void;
};

export const MachinesTable = (props: MachinesTableProps) => {
  const { machines, roundTripMsByMachineId, localStatus, notice, canPing, onPing, onRemove } = props;
  const [machineBeingRenamed, setMachineBeingRenamed] = useState<MachineSummary | null>(null);

  return (
    <PageBody
      actions={
        <>
          {notice && (
            <p role="alert" className="mr-auto text-sm text-destructive">
              {notice}
            </p>
          )}
          <Button variant="outline" className="h-11 rounded-full px-(--slag-space-5) md:h-9" disabled={!canPing || machines.length === 0} onClick={() => onPing()}>
            Ping all
          </Button>
          <PairMachineDialog machines={machines} />
        </>
      }
    >
      {machines.length === 0 ? (
        <EmptyPage>No machines</EmptyPage>
      ) : (
        <ul className="border-b *:border-t" aria-label="Machines">
          {machines.map((machine) => {
            const { machineId, machineName, isConnected, accounts } = machine;
            const roundTripMs = roundTripMsByMachineId[machineId];
            return (
              <li key={machineId} className="flex min-h-(--slag-space-7) flex-wrap items-center gap-(--slag-space-4) py-(--slag-space-3)">
                <div className="flex min-w-0 flex-1 flex-col gap-(--slag-space-1)">
                  <span className="truncate font-medium">{machineName}</span>
                  {localStatus?.machineName === machineName && <span className="tag text-muted-foreground">This machine</span>}
                </div>
                <div className="flex shrink-0 items-center gap-(--slag-space-3) text-sm">
                  {roundTripMs !== undefined && <span className="tag text-muted-foreground tabular-nums">{formatRoundTrip(roundTripMs)}</span>}
                  <Block fill={isConnected ? "done" : "none"} className={isConnected ? "text-success" : "text-muted-foreground"} />
                  <span className="tag">{isConnected ? "Connected" : "Offline"}</span>
                </div>
                <ActionMenu
                  label={`${machineName} actions`}
                  actions={[
                    { label: "Ping", icon: RadioIcon, isDisabled: !canPing || !isConnected, onChoose: () => onPing(machineId) },
                    { label: "Rename", icon: PencilIcon, onChoose: () => setMachineBeingRenamed(machine) },
                    { label: "Remove", icon: TrashIcon, isDestructive: true, onChoose: () => onRemove(machine) },
                  ]}
                />
                <MachineAccounts machineName={machineName} accounts={accounts} />
              </li>
            );
          })}
        </ul>
      )}
      <RenameDialog
        title="Rename machine"
        currentName={machineBeingRenamed?.machineName ?? null}
        onClose={() => setMachineBeingRenamed(null)}
        onRename={(name) => renameMachine(machineBeingRenamed?.machineId ?? "", name)}
      />
    </PageBody>
  );
};
