import { AlignLeftIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { REPLY_LEVEL_WORDS, describeReplyLevel } from "talos-shared";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

type ReplyLengthProps = { level: number; isOnline: boolean; onChange: (level: number) => void };

// How long the session's replies may be. The browser's own slider: shadcn's
// can't give its handle a name for screen readers.
export const ReplyLength = ({ level: reported, isOnline, onChange }: ReplyLengthProps) => {
  const [isOpen, setIsOpen] = useState(false);
  // Shown until the machine reports it, or on closing, if it never does.
  const [changed, setChanged] = useState<number | null>(null);
  useEffect(() => {
    if (changed === reported || !isOpen) setChanged(null);
  }, [changed, reported, isOpen]);
  const level = changed ?? reported;
  return (
    <Popover open={isOpen} onOpenChange={setIsOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" size="sm" className="h-11 rounded-full px-2 md:h-8 text-muted-foreground tabular-nums" aria-label={`Reply length ${level}`}>
          <AlignLeftIcon aria-hidden />
          {level}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" side="top" className="flex w-64 flex-col gap-2" aria-label="Reply length">
        <div className="flex justify-between text-sm tabular-nums">
          <span>{level}</span>
          <span className="text-muted-foreground">{describeReplyLevel(level)}</span>
        </div>
        <input
          type="range"
          min={1}
          max={REPLY_LEVEL_WORDS.length}
          step={1}
          value={level}
          disabled={!isOnline}
          aria-label="Reply length"
          aria-valuetext={`${level}, ${describeReplyLevel(level)}`}
          className="h-11 w-full accent-primary md:h-8"
          onChange={(event) => {
            const next = Number(event.target.value);
            setChanged(next);
            onChange(next);
          }}
        />
      </PopoverContent>
    </Popover>
  );
};
