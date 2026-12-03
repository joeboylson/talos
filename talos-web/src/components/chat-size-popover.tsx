import { ALargeSmallIcon, MinusIcon, PlusIcon } from "lucide-react";
import { useState } from "react";
import { CHAT_SIZE_STORAGE_KEY, CHAT_SIZES, parseChatSize, stepChatSize } from "@/chat-size";
import { IconButton } from "@/components/icon-button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

// Storage can be blocked (private windows): then it's the normal size, and a
// change lasts until the page is left.
const readStoredSize = () => {
  try {
    return parseChatSize(localStorage.getItem(CHAT_SIZE_STORAGE_KEY));
  } catch {
    return parseChatSize(null);
  }
};

export const useChatSize = () => {
  const [size, setSize] = useState(readStoredSize);
  const change = (next: number) => {
    setSize(next);
    try {
      localStorage.setItem(CHAT_SIZE_STORAGE_KEY, String(next));
    } catch {
      // Not saved: see readStoredSize.
    }
  };
  return [size, change] as const;
};

export const ChatSizePopover = ({ size, onChange }: { size: number; onChange: (size: number) => void }) => (
  <Popover>
    <PopoverTrigger asChild>
      <IconButton label="Text size" icon={<ALargeSmallIcon />} className="size-11 md:size-8" />
    </PopoverTrigger>
    <PopoverContent align="end" className="flex w-auto items-center gap-(--slag-space-3) p-(--slag-space-2)">
      <IconButton label="Smaller" icon={<MinusIcon />} className="size-11 md:size-8" disabled={size === CHAT_SIZES[0]} onClick={() => onChange(stepChatSize(size, -1))} />
      <span className="w-12 text-center text-sm tabular-nums">{Math.round(size * 100)}%</span>
      <IconButton label="Bigger" icon={<PlusIcon />} className="size-11 md:size-8" disabled={size === CHAT_SIZES.at(-1)} onClick={() => onChange(stepChatSize(size, 1))} />
    </PopoverContent>
  </Popover>
);
