import { ArrowRightLeftIcon } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { LIMITS, changeHandoffSettings, contextPercent, formatTokens, isContextHigh, type HandoffSettings, type HandoffTiming } from "talos-shared";
import { IconButton } from "@/components/icon-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import type { SessionRow } from "@/session-rows";

const TIMING_LABELS: Record<HandoffTiming, string> = { "after-task": "After task", "mid-task": "Mid-task" };

type PercentFieldProps = { label: string; percent: number; min: number; isAllowed: (percent: number) => boolean; onChange: (percent: number) => void };

// Saved once it's left, or at Enter, so a number half typed never is. One
// that isn't allowed goes back to what it was.
const PercentField = ({ label, percent, min, isAllowed, onChange }: PercentFieldProps) => {
  const inputId = useId();
  const [typed, setTyped] = useState<string | null>(null);
  const save = () => {
    const typedPercent = Number(typed);
    if (typed !== null && typedPercent !== percent && isAllowed(typedPercent)) onChange(typedPercent);
    setTyped(null);
  };
  return (
    <div className="flex items-center justify-between gap-4">
      <Label htmlFor={inputId}>{label}</Label>
      <Input
        id={inputId}
        type="number"
        inputMode="numeric"
        min={min}
        max={LIMITS.maxHandoffPercent}
        className="w-20"
        value={typed ?? percent}
        aria-invalid={typed !== null && !isAllowed(Number(typed))}
        onChange={(event) => setTyped(event.target.value)}
        onBlur={save}
        onKeyDown={(event) => event.key === "Enter" && save()}
      />
    </div>
  );
};

type HandoffPopoverProps = {
  sessionRow: SessionRow;
  onHandOff: () => void;
  onChangeSettings: (settings: HandoffSettings) => void;
};

// How full the conversation is. Opened, it hands the session off, or sets when
// its machine's sessions do.
export const HandoffPopover = ({ sessionRow, onHandOff, onChangeSettings }: HandoffPopoverProps) => {
  const { context, handoff, handoffSettings: reported, isMachineConnected } = sessionRow;
  const switchId = useId();
  const timingId = useId();
  const [isOpen, setIsOpen] = useState(false);
  // All the settings go at once, so a second quick change builds on the first,
  // not on what the machine reported before it. Dropped once the machine
  // reports the same, or on closing, if it never does.
  const [changedSettings, setChangedSettings] = useState<HandoffSettings | null>(null);
  const isReported = JSON.stringify(changedSettings) === JSON.stringify(reported);
  useEffect(() => {
    if (isReported || !isOpen) setChangedSettings(null);
  }, [isReported, isOpen]);
  const handoffSettings = changedSettings ?? reported;
  if (!context || !handoffSettings) return null;
  const change = (changed: Partial<HandoffSettings>) => {
    const settings = changeHandoffSettings(handoffSettings, changed);
    if (!settings) return;
    setChangedSettings(settings);
    onChangeSettings(settings);
  };
  const isAllowed = (changed: Partial<HandoffSettings>) => changeHandoffSettings(handoffSettings, changed) !== null;
  const percent = `${contextPercent(context)}%`;

  return (
    <Popover open={isOpen} onOpenChange={setIsOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="xs" className="text-muted-foreground tabular-nums" aria-label={`Context ${percent}${handoff ? ", handing off" : ""}`}>
          {handoff ? <Spinner className="size-3" aria-hidden /> : isContextHigh(context, handoffSettings) && <span className="size-2 rounded-full bg-amber-500" />}
          {percent}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="flex w-64 flex-col gap-4"
        aria-label="Context"
        // Not its first button, which a stray Enter would press.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus();
        }}
      >
        <div className="flex items-center justify-between text-sm tabular-nums">
          {formatTokens(context.usedTokens)} / {formatTokens(context.maxTokens)}
          <IconButton
            label="Hand off"
            icon={handoff ? <Spinner aria-hidden /> : <ArrowRightLeftIcon />}
            variant="outline"
            size="icon-sm"
            disabled={!isMachineConnected || handoff !== undefined}
            onClick={() => {
              setIsOpen(false);
              onHandOff();
            }}
          />
        </div>
        <fieldset disabled={!isMachineConnected} className="flex flex-col gap-3" aria-label={`${sessionRow.machineName} handoff settings`}>
          <PercentField
            label="Warn %"
            percent={handoffSettings.warnPercent}
            min={LIMITS.minWarnPercent}
            isAllowed={(warnPercent) => isAllowed({ warnPercent })}
            onChange={(warnPercent) => change({ warnPercent })}
          />
          <div className="flex items-center justify-between gap-4">
            <Label htmlFor={switchId}>Auto</Label>
            <Switch id={switchId} checked={handoffSettings.isAuto} onCheckedChange={(isAuto) => change({ isAuto })} />
          </div>
          {handoffSettings.isAuto && (
            <PercentField
              label="Auto %"
              percent={handoffSettings.autoPercent}
              min={LIMITS.minAutoPercent}
              isAllowed={(autoPercent) => isAllowed({ autoPercent })}
              onChange={(autoPercent) => change({ autoPercent })}
            />
          )}
          <div className="flex items-center justify-between gap-4">
            <Label htmlFor={timingId}>When</Label>
            <Select value={handoffSettings.timing} onValueChange={(timing) => change({ timing: timing as HandoffTiming })} disabled={!isMachineConnected}>
              <SelectTrigger id={timingId} size="sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(TIMING_LABELS).map(([timing, label]) => (
                  <SelectItem key={timing} value={timing}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </fieldset>
      </PopoverContent>
    </Popover>
  );
};
