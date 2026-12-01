import { CheckIcon, PlayIcon, RepeatIcon, RotateCcwIcon, SquareIcon } from "lucide-react";
import { useEffect, useId, useState, type FormEvent } from "react";
import { LIMITS, type LoopAction, type LoopChange, type LoopShown } from "talos-shared";
import { IconButton } from "@/components/icon-button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { canEditText, changeFromForm, formFromLoop, formatRunTime, isChangeSaved, runLabel, type LimitKind, type LoopForm, type MessageKind } from "@/loop-form";
import type { SessionRow } from "@/session-rows";

const LoopRuns = ({ loop }: { loop: LoopShown }) => (
  <div className="flex flex-col gap-2 text-sm tabular-nums">
    <div className="flex justify-between gap-4">
      <span>{loop.hasEnded ? "Ended" : loop.nextRunMs === null ? "No next run" : `Next ${formatRunTime(loop.nextRunMs)}`}</span>
      <span>{"runs" in loop.limit ? `${loop.sentRuns} / ${loop.limit.runs}` : `${loop.sentRuns} sent`}</span>
    </div>
    {loop.recentRuns.length > 0 && (
      <ul aria-label="Runs" className="max-h-32 overflow-y-auto text-muted-foreground">
        {loop.recentRuns.toReversed().map((run) => (
          <li key={`${run.atMs}:${run.outcome}:${runLabel(run)}`} className="flex justify-between gap-4">
            <span>{formatRunTime(run.atMs)}</span>
            <span>{runLabel(run)}</span>
          </li>
        ))}
      </ul>
    )}
  </div>
);

type LoopDialogProps = {
  sessionRow: SessionRow;
  notice: string | null;
  onSave: (change: LoopChange) => void;
  onStop: () => void;
};

// A session's loop: its runs, and a form to start or change it.
export const LoopDialog = ({ sessionRow, notice, onSave, onStop }: LoopDialogProps) => {
  const { loop, isMachineConnected } = sessionRow;
  const scheduleId = useId();
  const [isOpen, setIsOpen] = useState(false);
  // Filled in as it opens, so a report meanwhile doesn't undo typing. What's
  // sent is compared with the loop as it was then, for the same reason.
  const [opened, setOpened] = useState(loop);
  const [form, setForm] = useState<LoopForm>(() => formFromLoop(loop));
  // Stays open until the machine has the change, so a refusal shows here.
  const [asked, setAsked] = useState<{ change: LoopChange | "stop"; before: LoopShown | undefined } | null>(null);
  const isSaved = asked !== null && (asked.change === "stop" ? !loop : isChangeSaved(asked.change, asked.before, loop));
  useEffect(() => {
    if (!isSaved) return;
    setAsked(null);
    setIsOpen(false);
  }, [isSaved]);

  const set = (change: Partial<LoopForm>) => setForm((current) => ({ ...current, ...change }));
  const open = (isOpening: boolean) => {
    if (isOpening) {
      setOpened(loop);
      setForm(formFromLoop(loop));
    }
    setAsked(null);
    setIsOpen(isOpening);
  };
  const save = (action: LoopAction) => {
    const change = changeFromForm(action, form, opened);
    if (!change) return;
    setAsked({ change, before: loop });
    onSave(change);
  };
  const stop = () => {
    setAsked({ change: "stop", before: loop });
    onStop();
  };
  const canSave = isMachineConnected && changeFromForm("edit", form, opened) !== null;
  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (canSave) save(opened ? "edit" : "start");
  };
  const isLooping = loop !== undefined && !loop.hasEnded;

  return (
    <>
      <IconButton
        label={isLooping ? "Loop, running" : loop ? "Loop, ended" : "Loop"}
        icon={<RepeatIcon />}
        variant={isLooping ? "secondary" : "ghost"}
        className="size-7"
        onClick={() => open(true)}
      />
      <Dialog open={isOpen} onOpenChange={open}>
        <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-md" aria-describedby={undefined}>
          <form onSubmit={handleSubmit} className="flex min-w-0 flex-col gap-4">
            <DialogHeader>
              <DialogTitle>Loop</DialogTitle>
            </DialogHeader>
            {loop && <LoopRuns loop={loop} />}
            <fieldset disabled={!isMachineConnected} className="flex min-w-0 flex-col gap-4">
              <div className="flex flex-col gap-2">
                <Select value={form.messageKind} onValueChange={(messageKind) => set({ messageKind: messageKind as MessageKind })} disabled={!isMachineConnected}>
                  <SelectTrigger aria-label="Message from">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="text">Message</SelectItem>
                    <SelectItem value="file">File</SelectItem>
                  </SelectContent>
                </Select>
                {form.messageKind === "file" ? (
                  <Input
                    aria-label="File"
                    value={form.file}
                    placeholder="/path/to/file"
                    className="font-mono"
                    maxLength={LIMITS.maxPathLength}
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    onChange={(event) => set({ file: event.target.value })}
                  />
                ) : (
                  <Textarea
                    aria-label="Message"
                    value={form.text}
                    className="max-h-40"
                    maxLength={LIMITS.maxLoopTextLength}
                    readOnly={!canEditText(opened)}
                    onChange={(event) => set({ text: event.target.value })}
                  />
                )}
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor={scheduleId}>Schedule (cron)</Label>
                <Input
                  id={scheduleId}
                  value={form.schedule}
                  className="font-mono"
                  maxLength={LIMITS.maxScheduleLength}
                  autoComplete="off"
                  onChange={(event) => set({ schedule: event.target.value })}
                />
              </div>
              <div className="flex gap-2">
                <Select value={form.limitKind} onValueChange={(limitKind) => set({ limitKind: limitKind as LimitKind })} disabled={!isMachineConnected}>
                  <SelectTrigger aria-label="Limit">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="runs">Runs</SelectItem>
                    <SelectItem value="until">Until</SelectItem>
                  </SelectContent>
                </Select>
                {form.limitKind === "runs" ? (
                  <Input
                    aria-label="Runs"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={LIMITS.maxLoopRuns}
                    value={form.runs}
                    onChange={(event) => set({ runs: event.target.value })}
                  />
                ) : (
                  <Input aria-label="Until" type="datetime-local" value={form.until} onChange={(event) => set({ until: event.target.value })} />
                )}
              </div>
            </fieldset>
            {asked && notice && <p className="text-sm text-destructive">{notice}</p>}
            <div className="flex justify-end gap-2">
              {opened && (
                <>
                  <IconButton label="Stop loop" icon={<SquareIcon />} variant="outline" type="button" disabled={!isMachineConnected} onClick={stop} />
                  <IconButton label="Restart loop" icon={<RotateCcwIcon />} variant="outline" type="button" disabled={!canSave} onClick={() => save("restart")} />
                </>
              )}
              <IconButton label={opened ? "Save loop" : "Start loop"} icon={opened ? <CheckIcon /> : <PlayIcon />} variant="default" type="submit" disabled={!canSave} />
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
};
