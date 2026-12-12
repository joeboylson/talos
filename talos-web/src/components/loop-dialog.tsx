import { useEffect, useId, useState, type FormEvent } from "react";
import { LIMITS, type LoopAction, type LoopChange, type LoopShown } from "talos-shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { canEditText, changeFromForm, formFromLoop, formatRunTime, isChangeSaved, runLabel, type LimitKind, type LoopForm, type MessageKind } from "@/loop-form";
import { useReturnFocus } from "@/hooks/use-return-focus";
import { TALL_SELECT } from "@/components/main-button";
import type { SessionRow } from "@/session-rows";

const LoopRuns = ({ loop }: { loop: LoopShown }) => (
  <div className="flex flex-col gap-2 text-sm tabular-nums">
    <div className="flex justify-between gap-4">
      <span>{loop.hasEnded ? "Ended" : loop.nextRunMs === null ? ("runs" in loop.limit ? "Not this week" : "No next run") : `Next ${formatRunTime(loop.nextRunMs)}`}</span>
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
  onClose: () => void;
};

// A session's loop: its runs, and a form to start or change it.
// Drawn only while it's open, so each opening starts from the loop as it is.
export const LoopDialog = ({ sessionRow, notice, onSave, onStop, onClose }: LoopDialogProps) => {
  const { loop, isMachineConnected } = sessionRow;
  const scheduleId = useId();
  const returnFocus = useReturnFocus();
  // As it was when opened, so a report meanwhile doesn't undo typing. What's
  // sent is compared with the loop as it was then, for the same reason.
  const [opened] = useState(loop);
  const [form, setForm] = useState<LoopForm>(() => formFromLoop(loop));
  // Stays open until the machine has the change, so a refusal shows here.
  const [asked, setAsked] = useState<{ change: LoopChange | "stop"; before: LoopShown | undefined } | null>(null);
  const isSaved = asked !== null && (asked.change === "stop" ? !loop : isChangeSaved(asked.change, asked.before, loop));
  useEffect(() => {
    if (isSaved) onClose();
  }, [isSaved, onClose]);

  const set = (change: Partial<LoopForm>) => setForm((current) => ({ ...current, ...change }));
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

  return (
    <Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-md" aria-describedby={undefined} {...returnFocus}>
        <form onSubmit={handleSubmit} className="flex min-w-0 flex-col gap-4">
          <DialogHeader>
            <DialogTitle>Loop</DialogTitle>
          </DialogHeader>
          {loop && <LoopRuns loop={loop} />}
          <fieldset disabled={!isMachineConnected} className="flex min-w-0 flex-col gap-4">
            <div className="flex flex-col gap-2">
              <Select value={form.messageKind} onValueChange={(messageKind) => set({ messageKind: messageKind as MessageKind })} disabled={!isMachineConnected}>
                <SelectTrigger className={TALL_SELECT} aria-label="Message from">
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
                  className="h-11 font-mono md:h-9"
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
                className="h-11 font-mono md:h-9"
                maxLength={LIMITS.maxScheduleLength}
                autoComplete="off"
                onChange={(event) => set({ schedule: event.target.value })}
              />
            </div>
            <div className="flex gap-2">
              <Select value={form.limitKind} onValueChange={(limitKind) => set({ limitKind: limitKind as LimitKind })} disabled={!isMachineConnected}>
                <SelectTrigger className={TALL_SELECT} aria-label="Limit">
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
                  className="h-11 md:h-9"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={LIMITS.maxLoopRuns}
                  value={form.runs}
                  onChange={(event) => set({ runs: event.target.value })}
                />
              ) : (
                <Input aria-label="Until" type="datetime-local" className="h-11 md:h-9" value={form.until} onChange={(event) => set({ until: event.target.value })} />
              )}
            </div>
          </fieldset>
          {asked && notice && <p role="alert" className="text-sm text-destructive">{notice}</p>}
          <div className="flex flex-wrap justify-end gap-(--slag-space-3)">
            {opened && (
              <>
                <Button className="mr-auto h-11 rounded-full text-destructive md:h-9" variant="ghost" type="button" disabled={!isMachineConnected} onClick={stop}>
                  Stop loop
                </Button>
                <Button className="h-11 rounded-full md:h-9" variant="outline" type="button" aria-label="Restart loop" disabled={!canSave} onClick={() => save("restart")}>
                  Restart
                </Button>
              </>
            )}
            <Button className="h-11 rounded-full md:h-9" type="submit" aria-label={opened ? "Save loop" : "Start loop"} disabled={!canSave}>
              {opened ? "Save" : "Start"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
};
